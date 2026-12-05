// The scrcpy window that shows the user a phone while an agent uses it. Before a tool touches or reads a phone's
// screen, the server looks for a scrcpy.exe already showing that phone (one the user opened counts) and starts one
// when there is none. scrcpy exits when its connection drops (cable out), so the check runs before every such
// tool; a recorded pid that is still alive skips the slower process listing.
// mirror.enabled in config.json, or BORGES_ANDROID_MIRROR (which wins), turns this off.
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { findProgram, run } from './adb.mjs';
import { scrcpyLockFile, scrcpyLogFile, scrcpyStateFile, trayStateFile } from './state.mjs';

const RECHECK_MS = 60000; // how long a recorded pid is trusted before the process list is read again
const RETRY_MS = 60000; // a window that died soon after it was opened is not reopened before this
const LOCK_STALE_MS = 20000;
const ON = /^(1|on|true|yes|ligad[oa])$/i;
const OFF = /^(0|off|false|no|desligad[oa])$/i;
const LIST = "$ProgressPreference = 'SilentlyContinue'; Get-CimInstance Win32_Process -Filter \"Name='scrcpy.exe'\" | Select-Object ProcessId, CommandLine | ConvertTo-Json -Compress";
// Where a scrcpy's window is now: the client area's top-left corner on the screen and its size, which is
// what --window-x/-y/-width/-height set (SDL places the client area), in physical pixels. Only user32 knows,
// through C# that takes about a second to compile, so it runs on a window that was found, never while one
// opens. A minimized or hidden window prints nothing.
const PLACE = (pid) => `$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class BorgesScrcpyWindow {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  public static string Place(uint pid) {
    string found = null;
    try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { }
    EnumWindows((h, p) => {
      uint owner; GetWindowThreadProcessId(h, out owner);
      if (owner != pid || !IsWindowVisible(h) || IsIconic(h) || GetWindowTextLength(h) == 0) return true;
      RECT r; POINT o = new POINT();
      if (!GetClientRect(h, out r) || !ClientToScreen(h, ref o) || r.R < 50 || r.B < 50) return true;
      found = o.X + "," + o.Y + "," + r.R + "," + r.B;
      return false;
    }, IntPtr.Zero);
    return found;
  }
}
'@
[BorgesScrcpyWindow]::Place(${Number(pid)})`;

// Windows only. BORGES_ANDROID_MIRROR says on or off when set; otherwise mirror.enabled in config.json.
export function mirrorEnabled(env = process.env, config = null, platform = process.platform) {
  if (platform !== 'win32') return false;
  const v = String(env.BORGES_ANDROID_MIRROR ?? '').trim();
  if (OFF.test(v)) return false;
  if (ON.test(v)) return true;
  return config?.mirror?.enabled !== false;
}

// Splits a Windows command line close enough to how scrcpy reads it: spaces end a word unless quoted,
// and the quotes go away.
export function splitCommandLine(cmd = '') {
  const words = [];
  let word = '';
  let started = false;
  let quoted = false;
  for (const ch of String(cmd)) {
    if (ch === '"') {
      quoted = !quoted;
      started = true;
    } else if (!quoted && (ch === ' ' || ch === '\t')) {
      if (started) words.push(word);
      word = '';
      started = false;
    } else {
      word += ch;
      started = true;
    }
  }
  if (started) words.push(word);
  return words;
}

// The adb ids a scrcpy command line names (--serial, -s, --tcpip) and its --window-title.
export function scrcpyTargets(cmd) {
  const w = splitCommandLine(cmd);
  const ids = [];
  let title = '';
  for (let i = 0; i < w.length; i += 1) {
    const a = w[i];
    let m;
    if ((m = /^--(?:serial|tcpip)=(.+)$/.exec(a))) ids.push(m[1]);
    else if (a === '--serial' || a === '-s' || a === '--tcpip') ids.push(w[(i += 1)] || '');
    else if ((m = /^-s([^-].*)$/.exec(a))) ids.push(m[1]);
    else if ((m = /^--window-title=(.*)$/.exec(a))) title = m[1];
    else if (a === '--window-title') title = w[(i += 1)] || '';
  }
  return { ids: ids.filter(Boolean), title };
}

// Where a window sat, as scrcpy flags, to reopen it in the same place after it closed with its connection.
// rect is where it was on the screen (PLACE), since the user may have moved it; without one, the
// --window-x/-y/-width/-height it was started with. Borderless and always-on-top come from its command line either way.
export function placement(cmd, rect = null) {
  const w = splitCommandLine(cmd);
  const out = [];
  for (let i = 0; i < w.length; i += 1) {
    const m = /^--(window-x|window-y|window-width|window-height)(=.*)?$/.exec(w[i]);
    if (m) out.push(m[2] ? w[i] : `--${m[1]}=${w[(i += 1)] ?? ''}`);
    else if (/^--(window-borderless|always-on-top)$/.test(w[i])) out.push(w[i]);
  }
  return rect ? withRect(out, rect) : out;
}

// flags with their --window-x/-y/-width/-height taken from rect.
function withRect(flags, rect) {
  const rest = flags.filter((f) => !/^--window-(x|y|width|height)=/.test(f));
  return [`--window-x=${rect.x}`, `--window-y=${rect.y}`, `--window-width=${rect.w}`, `--window-height=${rect.h}`, ...rest];
}

// The tray icon looks at the windows every 2 s and writes where each one is to state\tray.json:
// placements[serial] = { X, Y, W, H, At }, the client area in physical pixels like seen, At in ms. It sees a
// window the user moved while no agent ran, which seen misses. Anything else in the file gives null.
export function trayPlace(file, serial) {
  const p = file?.placements?.[serial];
  if (!p || ![p.X, p.Y, p.W, p.H, p.At].every(Number.isInteger) || p.W < 50 || p.H < 50) return null;
  return { rect: { x: p.X, y: p.Y, w: p.W, h: p.H }, at: p.At };
}

// Where to reopen a window: the tray's place when the tray saw it after the last check here found it, else
// seen (where that check found it), else place (the flags it started with).
export function pickPlace(known, tray) {
  if (tray && tray.at > (known?.seenAt || 0)) return withRect(known?.seen || known?.place || [], tray.rect);
  return known?.seen || known?.place || [];
}

const norm = (s) => String(s || '').trim().toLowerCase();

// phone: { serial, ids: its adb ids right now (USB serial, ip:port, mDNS name), titles: its names }.
// A window that names adb ids shows this phone only when one of them is the phone's; a window that names
// none counts by its title. A scrcpy that shows no screen (showsScreen) never counts.
export function windowShows(cmd, phone) {
  if (!showsScreen(cmd)) return false;
  const { ids, title } = scrcpyTargets(cmd);
  if (ids.length) {
    const mine = new Set([phone.serial, ...(phone.ids || [])].map(norm));
    return ids.some((id) => mine.has(norm(id)));
  }
  return Boolean(title) && (phone.titles || []).some((t) => norm(t) === norm(title));
}

// False for a scrcpy with no window or no screen in it: a recording (`--no-window --record=...`), audio only, or
// OTG. While one runs, its phone still needs a window of its own. Anything else that looks for a phone's window
// (the tray icon) must skip the same kinds of scrcpy.
const NO_SCREEN = /^(-N|--no-window|--no-playback|--no-display|--no-video-playback|--no-video|--otg)$/;
const showsScreen = (cmd) => !splitCommandLine(cmd).some((w) => NO_SCREEN.test(w));

// Win32_Process rows for scrcpy.exe as PowerShell's ConvertTo-Json prints them: one object, a list, or nothing.
export function parseProcesses(out) {
  const text = String(out || '').trim();
  if (!text) return [];
  let rows;
  try {
    rows = JSON.parse(text);
  } catch {
    return [];
  }
  return (Array.isArray(rows) ? rows : [rows])
    .filter((r) => r && r.ProcessId)
    .map((r) => ({ pid: Number(r.ProcessId), cmd: String(r.CommandLine || '') }));
}

// "x,y,width,height" as PLACE prints it; null when the window was not found.
export function parsePlace(out) {
  const m = /^(-?\d+),(-?\d+),(\d+),(\d+)$/.exec(String(out || '').trim());
  return m ? { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) } : null;
}

async function powershell(script, what) {
  const ps = join(process.env.SystemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const r = await run(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { timeout: 20000 });
  if (r.code !== 0) throw new Error(`${what} falhou: ${(r.stderr || r.stdout).trim().slice(0, 200)}`);
  return r.stdout;
}

const listScrcpy = async () => parseProcesses(await powershell(LIST, 'a lista de processos'));
const windowPlace = async (pid) => parsePlace(await powershell(PLACE(pid), 'a leitura da posição da janela'));

// The screens connected now, as Windows Forms gives them (about 0.3 s, no C# to compile). Forms runs here
// without DPI awareness: exact while every screen is at 100% scale.
const SCREENS = "$ProgressPreference = 'SilentlyContinue'; Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { '{0},{1},{2},{3}' -f $_.Bounds.X, $_.Bounds.Y, $_.Bounds.Width, $_.Bounds.Height }";
const listScreens = async () => parseScreens(await powershell(SCREENS, 'a lista de telas'));

export const parseScreens = (out) => String(out || '').split(/\r?\n/).map(parsePlace).filter(Boolean);

// A saved place whose title bar falls on no screen connected now (a laptop away from its second screen) would
// open a window nobody sees, so then scrcpy picks the place and size itself. screens null: not known, the place stays.
export function visiblePlace(flags, screens) {
  const at = (k) => Number(flags.find((f) => f.startsWith(`--window-${k}=`))?.split('=')[1]);
  const [x, y, w] = [at('x'), at('y'), at('width')];
  if (!screens?.length || !Number.isFinite(x) || !Number.isFinite(y)) return flags;
  const top = flags.includes('--window-borderless') ? y : y - 30; // the title bar sits above the client area
  const bar = { x, y: top, w: Number.isFinite(w) ? w : 300, h: 30 };
  const shown = screens.some((s) => Math.min(bar.x + bar.w, s.x + s.w) - Math.max(bar.x, s.x) >= 50
    && Math.min(bar.y + bar.h, s.y + s.h) - Math.max(bar.y, s.y) >= 10);
  return shown ? flags : flags.filter((f) => !/^--window-(x|y|width|height)=/.test(f));
}

export function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function readState() {
  try {
    return JSON.parse(readFileSync(scrcpyStateFile(), 'utf8'));
  } catch {
    return {};
  }
}

export function readTrayPlace(serial, env = process.env) {
  try {
    return trayPlace(JSON.parse(readFileSync(trayStateFile(env), 'utf8').replace(/^\uFEFF/, '')), serial);
  } catch {
    return null; // no tray icon, or its file half written
  }
}

function saveState(serial, entry) {
  const all = readState();
  all[serial] = { ...all[serial], ...entry };
  try {
    writeFileSync(scrcpyStateFile(), JSON.stringify(all));
  } catch {
    // another call is writing it; the next check lists the processes again
  }
}

// One opener at a time per phone, across every MCP server and shell call on this PC. A click waits for the
// lock; a tool goes on without the window rather than wait.
async function takeLock(path, waitMs = 0) {
  for (const until = Date.now() + waitMs; ; ) {
    if (tryLock(path)) return true;
    if (Date.now() >= until) return false;
    await new Promise((ok) => setTimeout(ok, 250));
  }
}

function tryLock(path) {
  try {
    closeSync(openSync(path, 'wx'));
    return true;
  } catch {
    // held by another call, or left behind by one that died
  }
  try {
    if (Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) {
      unlinkSync(path);
      closeSync(openSync(path, 'wx'));
      return true;
    }
  } catch {
    // someone else took it first
  }
  return false;
}

function dropLock(path) {
  try {
    unlinkSync(path);
  } catch {
    // already gone
  }
}

// What cmd.exe /s /c runs: every word in quotes, the output into the log. cmd expands %NAME% even inside
// quotes, so % goes, and so do quotes.
export function cmdLine(exe, args, logFile) {
  const q = (s) => `"${String(s).replace(/["%]/g, '')}"`;
  return `"${[exe, ...args].map(q).join(' ')} > ${q(logFile)} 2>&1"`;
}

// The flags a phone's window starts with. ports keeps each phone on its own range: two windows that start
// together on one range can swap streams (scrcpy sets SO_REUSEADDR, and Windows then lets both listen).
export const scrcpyArgs = (phone, place = []) => [`--serial=${phone.id}`, `--port=${phone.ports}`, `--window-title=${phone.title}`, '--no-audio', ...place];

// Started the way scrcpy's own scrcpy-noconsole.vbs does it: through cmd.exe, in a console with no window.
// scrcpy runs adb, a console program, for each step; with no console to share, every adb opened a console
// window of its own and took the focus. ADB makes scrcpy use the server's adb, never the copy beside scrcpy.exe.
// SDL_WINDOW_ACTIVATE_WHEN_SHOWN=0 keeps the focus where the user is typing (an SDL3 hint; recent scrcpy uses SDL3).
function startScrcpy(exe, phone, adb, place = []) {
  const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine(exe, scrcpyArgs(phone, place), scrcpyLogFile(phone.serial))], {
    cwd: win32.dirname(exe),
    windowsHide: true,
    windowsVerbatimArguments: true,
    stdio: 'ignore',
    env: { ...process.env, ADB: adb, SDL_WINDOW_ACTIVATE_WHEN_SHOWN: '0' },
  });
  child.on('error', () => {});
  child.unref();
  return child.pid;
}

// Node puts cmd.exe in a job that it kills when it exits; scrcpy, started by cmd, breaks away from that job.
// So the opener waits until the new scrcpy is in the process list: a shell call cannot end before cmd
// started it, and the state keeps scrcpy's own pid.
async function newScrcpy(id, before) {
  const old = new Set(before.map((p) => p.pid));
  for (const until = Date.now() + 8000; Date.now() < until; ) {
    const mine = (await listScrcpy().catch(() => [])).find((p) => !old.has(p.pid) && showsScreen(p.cmd) && scrcpyTargets(p.cmd).ids.some((x) => norm(x) === norm(id)));
    if (mine) return mine.pid;
    await new Promise((ok) => setTimeout(ok, 250));
  }
  return 0;
}

// Shows the phone in a scrcpy window unless one already does. phone: { serial, id (the adb id in use),
// ids, ports, title, titles }. scrcpy: the program (resolveTool); adb: the server's adb, by full path.
// asked: the user asked for the window (a click on the tray icon), so the process list is always read, a window
// that died a moment ago does not hold it back, and `enabled` (mirror off) does not apply. Returns { status, pid }.
export async function ensureMirror(phone, { adb, scrcpy = 'scrcpy', log = () => {}, asked = false, enabled = mirrorEnabled() } = {}) {
  if (process.platform !== 'win32') return { status: 'so-windows', pid: 0 };
  if (!asked && !enabled) return { status: 'desligado', pid: 0 };
  const exe = findProgram(scrcpy);
  if (!exe) return { status: 'sem-scrcpy', pid: 0 };
  const known = readState()[phone.serial];
  const now = Date.now();
  if (!asked && known && alive(known.pid)) {
    if (now - (known.checked || 0) < RECHECK_MS) return { status: 'aberta', pid: known.pid };
  } else if (!asked && known?.started && known.startedId === phone.id && now - known.started < RETRY_MS) {
    return { status: 'falhou-agora-ha-pouco', pid: 0 };
  }
  const lock = scrcpyLockFile(phone.serial);
  if (!(await takeLock(lock, asked ? 15000 : 0))) return { status: 'outra-chamada-abrindo', pid: 0 };
  try {
    // A window that died is about to be reopened: the screens are read meanwhile, to check its place.
    const reopening = !(known && alive(known.pid));
    const [before, screens] = await Promise.all([listScrcpy(), reopening ? listScreens().catch(() => null) : null]);
    const hit = before.find((p) => windowShows(p.cmd, phone));
    if (hit) {
      // seen: where the window is now, since the user may have moved it (a minimized one keeps the last place
      // seen). place: the flags it was started with.
      const rect = await windowPlace(hit.pid).catch(() => null);
      saveState(phone.serial, { pid: hit.pid, checked: Date.now(), started: 0, place: placement(hit.cmd), ...(rect && { seen: placement(hit.cmd, rect), seenAt: Date.now() }) });
      return { status: 'aberta', pid: hit.pid };
    }
    const started = Date.now();
    const saved = pickPlace(known, readTrayPlace(phone.serial));
    const place = visiblePlace(saved, screens || (await listScreens().catch(() => null)));
    if (place.length < saved.length) log(`scrcpy: o lugar salvo de "${phone.title}" não cai em nenhuma tela ligada agora; o scrcpy escolhe onde abrir`);
    const shell = startScrcpy(exe, phone, adb, place);
    const pid = await newScrcpy(phone.id, before);
    saveState(phone.serial, { pid: pid || shell, checked: Date.now(), started, startedId: phone.id });
    if (!pid) {
      log(`scrcpy: a janela "${phone.title}" (${phone.id}) não apareceu na lista de processos em 8 s`);
      return { status: 'nao-abriu', pid: 0 };
    }
    log(`scrcpy: abri a janela "${phone.title}" (${phone.id}), pid ${pid}`);
    return { status: 'abriu', pid };
  } finally {
    dropLock(lock);
  }
}
