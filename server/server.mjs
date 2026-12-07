// phone-pilot: MCP server (stdio) that lets an agent see and drive the user's Android phones over adb, by USB
// or Wi-Fi: screenshots, the accessibility tree (uiautomator), taps, swipes, keys, text and share intents.
// config.json (lib/config.mjs) lists the phones and the default one, and is read again whenever it changes;
// lib/devices.mjs picks the phone for each tool and its connection. Before a tool touches or reads a phone's
// screen, lib/mirror.mjs opens that phone's scrcpy window. While it acts, a purple arrow with a short word beside it
// (tocando, digitando, pensando...) shows the user, on the phone and in scrcpy, where each touch lands and what the
// agent is doing (lib/pointer.mjs). list_media, pull_media and copy_media move photos and videos between the PC and
// the phones through adb only: no screen, no window, no arrow (lib/media.mjs, lib/transfer.mjs). post_guide hands
// out the guide for posting from a phone's app (lib/posting.mjs, poster/lib/recipes.mjs).
// No dependencies: Node >= 22. The command line (README.md) runs one tool from a shell, keeping refs and the
// screenshot frame in state\cli.json between calls, and prints JSON for the installer and the tray icon.
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Device, adbPath, connect, ffmpegPath, findProgram, listDevices, mdnsServices, run, useTools } from './lib/adb.mjs';
import { defaultSerial, phonesTable, portsForPhone, resolveTool, watchConfig } from './lib/config.mjs';
import {
  NO_DETAILS, detailsCommand, groupPhones, linkLabel, parseDetails, phoneLabel, phoneSummary, pickPhone, wantedSerial,
} from './lib/devices.mjs';
import { doctorReport } from './lib/doctor.mjs';
import { buildInstructions, deviceHint, phoneArgHint, pullHint } from './lib/instructions.mjs';
import {
  MEDIA_FOLDERS, albumName, checkAlbum, clearAlbumCommands, countArg, defaultPullDir, formatSize, idsArg, indexedQuery,
  mediaLine, mediaQuery, pcFolder, readMediaRows, transferTimeout,
} from './lib/media.mjs';
import { ensureMirror, mirrorEnabled } from './lib/mirror.mjs';
import {
  LOCAL_JAR, Pointer, THINKING, cleanupCommand, cueWord, pointerEnabled, remoteJar, startCommand,
} from './lib/pointer.mjs';
import { postGuide } from './lib/posting.mjs';
import { cliStateFile, ownerFile } from './lib/state.mjs';
import { asciiFallback, inputTextCommands, keyCodes, shQuote, untypeable } from './lib/text.mjs';
import { copyThroughPc, pullInto } from './lib/transfer.mjs';
import { center, matches, parseDump, render, selectNodes } from './lib/ui.mjs';

// The product's version: VERSION sits beside the server folder, in the repo and in the installed app\ alike.
function readVersion() {
  try {
    return readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'VERSION'), 'utf8').trim() || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const VERSION = readVersion();
const COMMAND = process.argv[2];
const CLI = ['call', 'list', 'id', 'phones', 'mirror', 'doctor'].includes(COMMAND);
const OWNER_ID = process.env.PHONE_PILOT_OWNER || (CLI ? 'cli' : `mcp:${process.pid}`);
const REMOTE_UI = '/data/local/tmp/phone-pilot-ui.xml';
const REMOTE_SHARE = '/data/local/tmp/phone-pilot-share.txt';
const OTHER_SESSION_MS = 30000;
const POINTER_IDLE_MS = 5 * 60 * 1000;

const log = (...a) => process.stderr.write(`[phone-pilot] ${a.join(' ')}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (v) => (v === undefined || v === null ? '' : String(v).trim());

const state = {
  device: null, // { key, dev, at }: the last pick, kept 5 s
  ready: null, // { serial, at } of the last lock-screen check that passed
  frame: null, // { serial, fw, fh, dw, dh }: last screenshot in its own pixels vs the phone's
  refs: [], // bounds by ref (1-based) from the last snapshot
  refSerial: null,
  screen: null, // { serial, w, h }: the last screen size read
  pointerLast: {}, // where the agent's arrow last stood, by serial (kept between shell calls)
  serials: {}, // "ip:port transport_id" -> the serial of the phone behind it, asked once
};

// ------------------------------------------------------------------ config.json
const readConfig = watchConfig();
let cfg = null; // { loaded, config, phones (by serial), fallback (default serial), pointerOn }

// One stat per call; what config.json says applies again as soon as it changes. True when it changed after the
// first read, so the client can be told to list the tools again.
function refresh() {
  const loaded = readConfig();
  if (cfg && !loaded.changed) {
    cfg.loaded = loaded;
    return false;
  }
  const first = !cfg;
  const { config } = loaded;
  useTools({ adb: resolveTool('adb', config), ffmpeg: resolveTool('ffmpeg', config) });
  cfg = { loaded, config, phones: phonesTable(config), fallback: defaultSerial(config), pointerOn: pointerEnabled(process.env, config) };
  state.device = null;
  for (const p of pointers.values()) {
    p.enabled = cfg.pointerOn;
    if (!p.enabled) p.close().catch(() => {});
  }
  if (!first) log(`config.json mudou: ${config.phones.length} celular(es)${loaded.error ? `; ${loaded.error}` : ''}`);
  return !first;
}

// ------------------------------------------------------------------ shell calls' state
function loadCliState() {
  if (!CLI) return;
  try {
    const saved = JSON.parse(readFileSync(cliStateFile(), 'utf8'));
    state.frame = saved.frame || null;
    state.refs = saved.refs || [];
    state.refSerial = saved.refSerial || null;
    state.screen = saved.screen || null;
    state.pointerLast = saved.pointerLast || {};
    state.serials = saved.serials || {};
  } catch {
    /* no file yet, or a broken one: only the refs are lost */
  }
}

function saveCliState() {
  if (!CLI) return;
  for (const [serial, p] of pointers) if (p.last) state.pointerLast[serial] = p.last;
  try {
    writeFileSync(cliStateFile(), JSON.stringify({
      frame: state.frame, refs: state.refs, refSerial: state.refSerial, screen: state.screen, pointerLast: state.pointerLast, serials: state.serials,
    }));
  } catch (e) {
    log('não gravei o estado da linha de comando:', e.message);
  }
}

// id, phones, mirror and doctor only learn which phone stands behind an ip:port. A mirror takes up to 8 s, and a
// `call snapshot` from another shell meanwhile writes refs that must survive it: so only the serials go
// back, merged into the file as it is now.
function saveCliSerials() {
  if (!CLI) return;
  let saved = {};
  try {
    saved = JSON.parse(readFileSync(cliStateFile(), 'utf8')) || {};
  } catch {
    /* no file yet, or a broken one */
  }
  try {
    writeFileSync(cliStateFile(), JSON.stringify({ ...saved, serials: { ...(saved.serials || {}), ...state.serials } }));
  } catch {
    /* the serials are asked again next time */
  }
}

// ------------------------------------------------------------------ devices and guards
const devices = new Map(); // phone serial -> Device: one object per phone, whatever connection it uses now
const wifiTried = new Map(); // phone serial -> when it was last looked for on Wi-Fi

// adb's connections grouped by phone (lib/devices.mjs). An ip:port names no phone, so it is asked, once.
async function phonesNow() {
  const entries = await listDevices();
  for (const e of entries) {
    if (e.serial || e.state !== 'device') continue;
    const key = `${e.id} ${e.transportId}`;
    if (!state.serials[key]) {
      const r = await run(adbPath(), ['-s', e.id, 'shell', 'getprop ro.serialno'], { timeout: 8000 }).catch(() => null);
      const serial = r?.code === 0 ? r.stdout.trim() : '';
      if (serial) state.serials[key] = serial;
    }
    e.serial = state.serials[key] || null;
  }
  return groupPhones(entries);
}

// With the cable out, a phone with wireless debugging on still announces itself on the network (mDNS), and
// adb connects there with the key it authorized over USB. At most every 15 s per phone: an address that
// stopped answering takes seconds to fail.
async function reachOverWifi(serial) {
  if (!serial || Date.now() - (wifiTried.get(serial) || 0) < 15000) return false;
  wifiTried.set(serial, Date.now());
  for (const s of await mdnsServices()) {
    if (s.serial !== serial || s.type !== '_adb-tls-connect._tcp') continue;
    const r = await connect(s.address);
    log(`Wi-Fi ${serial} ${s.address}: ${r.out}`);
    if (r.ok) return true;
  }
  return false;
}

const pick = (list, target) => pickPhone(list, { want: target, fallback: cfg.fallback, phones: cfg.phones });

// The phone a tool acts on: its device argument, else PHONE_PILOT_SERIAL, else the default phone in config.json,
// else the only phone in adb. The tools that only move files pass warm=false, so nothing starts on the phone for them.
async function device(want, { warm = true } = {}) {
  const ready = (d) => (warm ? warmed(d) : d);
  const target = clean(want) || clean(process.env.PHONE_PILOT_SERIAL);
  const cached = state.device;
  if (cached && cached.key === target && Date.now() - cached.at < 5000) return ready(cached.dev);
  let phone;
  try {
    phone = pick(await phonesNow(), target);
  } catch (e) {
    const serial = wantedSerial(target, { phones: cfg.phones, fallback: cfg.fallback });
    if (!/^\[(sem-celular|nao-autorizado)\]/.test(e.message) || !(await reachOverWifi(serial))) throw e;
    phone = await pickSettled(target);
  }
  let dev = devices.get(phone.serial);
  if (dev) dev.use(phone);
  else devices.set(phone.serial, (dev = new Device(phone)));
  state.device = { key: target, dev, at: Date.now() };
  return ready(dev);
}

// Right after adb connect, the new connection can read "connecting" or "authorizing" for a moment.
async function pickSettled(target) {
  for (let i = 1; ; i += 1) {
    try {
      return pick(await phonesNow(), target);
    } catch (e) {
      if (i >= 6) throw e;
      await sleep(500);
    }
  }
}

const phoneName = (dev) => cfg.phones[dev.serial]?.name || String(dev.info?.model || dev.serial).replace(/_/g, ' ');

// How a phone is reached: each adb connection, and the wireless debugging it announces without one.
function connections(p, services) {
  const parts = p.links.map((l) => `${linkLabel(l, services)}${l.state === 'device' ? '' : ` [${l.state}]`}`);
  const ad = services.find((s) => s.serial === p.serial && s.type === '_adb-tls-connect._tcp');
  if (ad && !p.links.some((l) => l.transport === 'wifi')) parts.push(`Wi-Fi ${ad.address} de reserva (conecta se o cabo sair)`);
  return parts.join(' + ');
}

// For status: the phones besides the one in use, the ones heard only on the network, and the configured ones
// that are nowhere.
function otherPhones(phones, services, dev) {
  const lines = [];
  for (const p of phones) {
    if (dev && p.serial === dev.serial) continue;
    const known = cfg.phones[p.serial];
    const about = known ? `${known.role ? `${known.role}; ` : ''}device="${p.serial}"` : `fora do config.json; device="${p.serial}"`;
    lines.push(`Outro: ${phoneLabel(p, cfg.phones)} por ${connections(p, services)} (${about})`);
  }
  const listed = new Set(phones.map((p) => p.serial));
  for (const s of services) {
    const who = cfg.phones[s.serial]?.name || s.serial || s.instance;
    if (s.type === '_adb-tls-connect._tcp' && !listed.has(s.serial)) {
      lines.push(`Só na rede: ${who} anuncia a depuração sem fio em ${s.address}; o servidor conecta quando uma ferramenta pedir esse celular.`);
    }
    if (s.type === '_adb-tls-pairing._tcp') lines.push(`Pareamento aberto: ${who} em ${s.address}.`);
  }
  const heard = new Set(services.map((s) => s.serial));
  for (const [serial, k] of Object.entries(cfg.phones)) {
    if (!listed.has(serial) && !heard.has(serial)) lines.push(`Ausente: ${k.name} (${serial}), do config.json, não está no adb nem anuncia a depuração sem fio.`);
  }
  return lines;
}

// The MCP server starts the arrow's program as soon as it talks to the phone, so the first touch does
// not wait for it. A shell call starts it only when it touches the screen.
function warmed(dev) {
  if (!CLI) pointerFor(dev).warm();
  return dev;
}

// [outra-sessao]: another caller acted on this same phone in the last 30 s. Each phone has its own claim.
function claimControl(dev, force) {
  const now = Date.now();
  const file = ownerFile(dev.serial);
  if (!force && existsSync(file)) {
    try {
      const o = JSON.parse(readFileSync(file, 'utf8'));
      if (o.id !== OWNER_ID && now - o.at < OTHER_SESSION_MS && ownerAlive(o)) {
        const ago = Math.round((now - o.at) / 1000);
        throw new Error(`[outra-sessao] Outra sessão (${o.id}) mexeu no ${phoneName(dev)} há ${ago} s. Espere 30 s uma vez e tente de novo; se continuar, avise o usuário.`);
      }
    } catch (e) {
      if (String(e.message).startsWith('[outra-sessao]')) throw e;
    }
  }
  try {
    writeFileSync(file, JSON.stringify({ id: OWNER_ID, pid: process.pid, at: now, serial: dev.serial }));
  } catch {
    /* the guard is best effort */
  }
}

function ownerAlive(o) {
  if (String(o.id).startsWith('cli')) return true; // shell calls are short-lived processes
  try {
    process.kill(o.pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function screenState(dev) {
  const out = await dev.shell(
    'dumpsys power | grep -m1 "mWakefulness="; '
      + 'dumpsys window | grep -E "mDreamingLockscreen|mShowingLockscreen|isKeyguardShowing|mKeyguardShowing|KeyguardShowing=" | head -6; '
      + 'dumpsys trust | grep -m1 "(current)"',
    { allowFail: true },
  );
  const wake = /mWakefulness=(\w+)/.exec(out)?.[1] || 'Unknown';
  const keyguard = /(Lockscreen|KeyguardShowing)=true/i.test(out);
  // Android 16 prints deviceLocked=0/1, older versions true/false.
  const locked = /deviceLocked=(1|true)\b/.test(out) ? true : /deviceLocked=(0|false)\b/.test(out) ? false : null;
  return { wake, awake: wake === 'Awake', keyguard, locked };
}

// Wakes the screen and clears a lock screen that needs no PIN. A PIN, pattern or password is the owner's.
async function ensureReady(dev) {
  if (state.ready && state.ready.serial === dev.serial && Date.now() - state.ready.at < 3000) return;
  let s = await screenState(dev);
  if (!s.awake) {
    await dev.shell('input keyevent 224');
    await sleep(600);
    s = await screenState(dev);
  }
  if (s.keyguard && s.locked !== true) {
    await dev.shell('wm dismiss-keyguard', { allowFail: true });
    await sleep(800);
    s = await screenState(dev);
  }
  if (s.keyguard || s.locked === true) {
    throw new Error(
      '[bloqueado] O celular está na tela de bloqueio com PIN, padrão ou senha. Só o dono do celular desbloqueia: nunca digite o PIN. '
        + 'Pare e avise o usuário em uma linha.',
    );
  }
  state.ready = { serial: dev.serial, at: Date.now() };
}

// Claims the phone and wakes it. With a target, the agent's arrow glides there meanwhile, and the touch
// goes in once the arrow has arrived.
async function prepareInput(a, target) {
  const dev = await device(a.device);
  claimControl(dev, a.force === true);
  const p = target ? await target(dev) : null;
  const aimed = p ? pointerFor(dev).aim(p) : null;
  await ensureReady(dev);
  await aimed;
  return { dev, p };
}

// ------------------------------------------------------------------ the agent's arrow on the phone
const pointers = new Map(); // serial -> Pointer
const pointerDevs = new Map(); // serial -> the Device last used for that phone

let cursorJarPath = null;
const cursorJar = () => (cursorJarPath ??= remoteJar());

// Copies the arrow's program (cursor/phone-pilot-cursor.jar) to the phone and removes older builds of it.
async function installCursor(dev) {
  await dev.push(LOCAL_JAR, cursorJar());
  await dev.shell(cleanupCommand(cursorJar()), { allowFail: true });
}

function pointerFor(dev) {
  // The transport can change under the same phone (USB, Wi-Fi), so the arrow reopens through the newest.
  pointerDevs.set(dev.serial, dev);
  let p = pointers.get(dev.serial);
  if (!p) {
    const current = () => pointerDevs.get(dev.serial);
    p = new Pointer({
      open: () => current().stream(['shell', startCommand(cursorJar())]),
      install: () => installCursor(current()),
      log,
      enabled: cfg.pointerOn,
      idleMs: CLI ? 0 : POINTER_IDLE_MS,
      waitMs: CLI ? 2500 : 700,
      last: state.pointerLast[dev.serial] || null,
    });
    pointers.set(dev.serial, p);
  }
  return p;
}

// ------------------------------------------------------------------ screen geometry and capture
function pngSize(buf) {
  if (buf.length < 24 || buf.readUInt32BE(12) !== 0x49484452) return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

async function screenSize(dev) {
  // Display 0: scrcpy's mirror is a virtual display that dumpsys can list first (596x1280 with --max-size=1280).
  const out = await dev.shell('dumpsys window displays | grep -A2 -E "Display: mDisplayId=0( |$)" | grep -m1 -o "cur=[0-9]*x[0-9]*"; wm size', { allowFail: true });
  const m = /cur=(\d+)x(\d+)/.exec(out) || /Override size: (\d+)x(\d+)/.exec(out) || /Physical size: (\d+)x(\d+)/.exec(out);
  if (!m) throw new Error(`não consegui ler o tamanho da tela: ${out.trim().slice(0, 200)}`);
  state.screen = { serial: dev.serial, w: Number(m[1]), h: Number(m[2]) };
  return state.screen;
}

// The agent's screenshots never show the arrow: it leaves the screen for the capture and comes back after.
async function capture(dev) {
  const pointer = pointerFor(dev);
  await pointer.settle();
  let png;
  try {
    png = await dev.execOut('screencap -p', { timeout: 20000 });
  } finally {
    pointer.reveal();
  }
  const size = pngSize(png);
  if (!size) throw new Error(`screencap não devolveu PNG (${png.length} bytes): ${png.toString('utf8', 0, 160)}`);
  state.screen = { serial: dev.serial, ...size };
  return { png, ...size };
}

async function toJpeg(png, width, crop) {
  const filters = [crop ? `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}` : null, `scale=${width}:-2:flags=lanczos`].filter(Boolean);
  const r = await run(
    ffmpegPath(),
    ['-hide_banner', '-loglevel', 'error', '-f', 'png_pipe', '-i', 'pipe:0', '-vf', filters.join(','), '-frames:v', '1',
      '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '3', 'pipe:1'],
    { input: png, binary: true, timeout: 20000 },
  );
  if (r.code !== 0 || !r.stdout.length) throw new Error(`ffmpeg falhou: ${r.stderr.slice(0, 300)}`);
  return r.stdout;
}

function image(buf, mime) {
  return { type: 'image', data: buf.toString('base64'), mimeType: mime };
}

const text = (t) => ({ content: [{ type: 'text', text: t }] });

// ------------------------------------------------------------------ accessibility tree
async function dumpXml(dev, full) {
  let why = '';
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const out = await dev.shell(
      `rm -f ${REMOTE_UI}; uiautomator dump ${full ? '' : '--compressed '}${REMOTE_UI} 2>&1; echo __PHONE_PILOT__; cat ${REMOTE_UI} 2>/dev/null`,
      { allowFail: true, timeout: 30000 },
    );
    const [msg, xml = ''] = out.split('__PHONE_PILOT__');
    if (xml.includes('<hierarchy')) return xml;
    why = msg.trim();
    await sleep(700);
  }
  throw new Error(
    `uiautomator não leu a tela (${why || 'sem resposta'}). Isso acontece com animação ou vídeo tocando: `
      + 'tente de novo em instantes ou use screenshot e coordinate.',
  );
}

async function readTree(dev, { full = false, interactiveOnly = false } = {}) {
  // uiautomator does not see the arrow's layers, so the arrow stays on screen meanwhile.
  const [xml, screen] = await Promise.all([dumpXml(dev, full), screenSize(dev)]);
  const nodes = parseDump(xml);
  const listed = selectNodes(nodes, { interactiveOnly, screen });
  return { nodes, listed, screen, pkg: nodes.find((n) => n.pkg)?.pkg || '?' };
}

function keepRefs(dev, listed) {
  state.refs = listed.map((n) => n.bounds);
  state.refSerial = dev.serial;
}

async function point(dev, a) {
  if (a.ref !== undefined && a.ref !== null) {
    const b = state.refSerial === dev.serial ? state.refs[Number(a.ref) - 1] : null;
    if (!b) throw new Error(`ref ${a.ref} não está no último snapshot (${state.refs.length} refs). Faça um snapshot novo.`);
    return { ...center(b), why: `ref ${a.ref}` };
  }
  if (Array.isArray(a.coordinate)) {
    const f = state.frame;
    if (!f || f.serial !== dev.serial) throw new Error('coordinate usa os pixels do último screenshot deste celular: tire um screenshot antes, ou use ref.');
    const [x, y] = a.coordinate.map(Number);
    return { x: Math.round((x * f.dw) / f.fw), y: Math.round((y * f.dh) / f.fh), why: `(${x}, ${y}) do screenshot` };
  }
  if (Array.isArray(a.device_xy)) {
    const [x, y] = a.device_xy.map((v) => Math.round(Number(v)));
    return { x, y, why: `(${x}, ${y}) em pixels do celular` };
  }
  throw new Error('Passe ref (do snapshot), coordinate (pixels do último screenshot) ou device_xy.');
}

// ------------------------------------------------------------------ tool helpers
const PKG = /^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/;
const COMPONENT = /^[A-Za-z][\w.]*\/[\w.$]+$/;

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif']);
const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.3gp']);

const album = () => checkAlbum(cfg.config.media.album);

// from: the item copy_media brings from the other phone, whose MediaStore gave its kind and folder there.
function mediaFile(path, position, from = null) {
  const local = String(path);
  if (!existsSync(local)) throw new Error(`Arquivo não encontrado no PC: ${local}`);
  const ext = extname(local).toLowerCase();
  const kind = from?.kind || (IMAGE_EXT.has(ext) ? 'image' : VIDEO_EXT.has(ext) ? 'video' : null);
  if (!kind) throw new Error(`[sem-suporte] ${basename(local)}: só imagem (${[...IMAGE_EXT].join(' ')}) ou vídeo (${[...VIDEO_EXT].join(' ')}).`);
  return { local, kind, folder: MEDIA_FOLDERS[kind], name: albumName(position, basename(local), from?.folder, album()), size: statSync(local).size };
}

async function clearAlbum(dev) {
  for (const cmd of clearAlbumCommands(album())) await dev.shell(cmd, { allowFail: true });
}

async function waitIndexed(dev, remote) {
  for (let i = 0; i < 10; i++) {
    const out = await dev.shell(indexedQuery(remote), { allowFail: true });
    if (/_id=\d+/.test(out)) return true;
    await sleep(500);
  }
  return false;
}

const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

// One file from the phone to the PC, with time for its size.
const pullFrom = (dev) => (item, local) => dev.pull(item.path, local, { timeout: transferTimeout(dev.transport, item.size) });

// Copies files into the phone's album in order, the last one newest, each indexed so pickers show it.
async function pushToAlbum(dev, files) {
  const lines = [];
  for (const f of files) {
    const dir = `/sdcard/${f.folder}/${album()}`;
    const remote = `${dir}/${f.name}`;
    await dev.shell(`mkdir -p ${shQuote(dir)}`);
    await dev.push(f.local, remote, { timeout: transferTimeout(dev.transport, f.size) });
    await dev.shell(`touch ${shQuote(remote)}; am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${shQuote(`file://${remote}`)} >/dev/null`);
    const indexed = await waitIndexed(dev, remote);
    lines.push(`${lines.length + 1}. ${f.name} (${f.kind === 'image' ? 'imagem' : 'vídeo'}, ${formatSize(f.size)}) → ${remote}${indexed ? '' : ' [ainda não apareceu na galeria]'}`);
    await sleep(1100); // distinct timestamps keep this order in the pickers
  }
  return lines;
}

// The phone's photos and videos that pass the filters, newest first, at most limit.
async function queryMedia(dev, filters, limit) {
  return readMediaRows(await dev.shell(mediaQuery(filters, limit), { timeout: 30000 }), phoneName(dev));
}

// What pull_media and copy_media act on: the ids list_media gave, in that order, or the newest that pass the filters.
async function pickMedia(dev, a) {
  const max = 100;
  const ids = idsArg(a.ids);
  if (ids && ids.length > max) throw new Error(`ids: no máximo ${max} por vez`);
  const count = ids ? ids.length : countArg(a.count, 1, max);
  const items = await queryMedia(dev, { kind: a.kind, folder: a.folder, name: a.name, ids }, count);
  if (ids) {
    const missing = ids.filter((id) => !items.some((i) => i.id === id));
    if (missing.length) throw new Error(`Não achei no ${phoneName(dev)}: id ${missing.join(', ')}. Rode list_media de novo.`);
    return ids.map((id) => items.find((i) => i.id === id));
  }
  if (!items.length) throw new Error(`Nenhuma foto ou vídeo no ${phoneName(dev)} com esses filtros.`);
  return items;
}

function checkPackage(p) {
  if (!PKG.test(p)) throw new Error(`pacote inválido: ${p}`);
  return p;
}

async function foreground(dev) {
  const out = await dev.shell('dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"', { allowFail: true });
  return /u\d+ ([\w.]+\/[\w.$]+)/.exec(out)?.[1] || '?';
}

// The finger's path for a scroll: [x1, y1, x2, y2] in phone pixels.
async function scrollMove(dev, a, amount) {
  let box;
  if (a.ref !== undefined) {
    box = state.refSerial === dev.serial ? state.refs[Number(a.ref) - 1] : null;
    if (!box) throw new Error(`ref ${a.ref} não está no último snapshot.`);
  } else {
    const s = await screenSize(dev);
    box = { x1: 0, y1: Math.round(s.h * 0.12), x2: s.w, y2: Math.round(s.h * 0.88) };
  }
  const c = center(box);
  const half = { x: ((box.x2 - box.x1) * amount) / 2, y: ((box.y2 - box.y1) * amount) / 2 };
  const moves = {
    down: [c.x, c.y + half.y, c.x, c.y - half.y],
    up: [c.x, c.y - half.y, c.x, c.y + half.y],
    right: [c.x + half.x, c.y, c.x - half.x, c.y],
    left: [c.x - half.x, c.y, c.x + half.x, c.y],
  };
  return moves[a.direction].map(Math.round);
}

async function typeInto(dev, a) {
  let body = String(a.text ?? '');
  const bad = untypeable(body);
  if (bad.length) {
    if (!a.ascii_fallback) {
      throw new Error(
        `[sem-suporte] O "input text" do Android não digita: ${bad.join(' ')}. Para o texto exato use share_text `
          + '(entrega o texto à tela de compartilhar do app), ou passe ascii_fallback=true para trocar por ASCII (’ vira \', — vira -, é vira e).',
      );
    }
    body = asciiFallback(body);
  }
  const enter = a.newline === 'shift+enter' ? 'input keycombination 59 66' : 'input keyevent 66';
  const lines = body.split('\n');
  // One "input text" sends its keys in a single burst, and some apps drop part of it, even from 7-character
  // pieces, while one key per command types the same text exactly.
  const perCall = a.slowly ? 40 : 8;
  for (let i = 0; i < lines.length; i += 1) {
    const cmds = inputTextCommands(lines[i], a.slowly ? 1 : undefined);
    if (i > 0) cmds.unshift(enter);
    for (let j = 0; j < cmds.length; j += perCall) await dev.shell(cmds.slice(j, j + perCall).join(' && '), { timeout: 30000 });
  }
  return body;
}

async function clearField(dev) {
  const r = await dev.shell('input keycombination 113 29 && input keyevent 67', { allowFail: true });
  if (/Error|Unknown|usage/i.test(r)) await dev.shell(`input keyevent 123 && input keyevent ${Array(400).fill(67).join(' ')}`);
}

// ------------------------------------------------------------------ tools
// Schemas and descriptions that name phones, the album or the networks are functions of h (hints()), so
// tools/list follows config.json.
const str = (description) => ({ type: 'string', description });
const num = (description) => ({ type: 'number', description });
const bool = (description) => ({ type: 'boolean', description });
const xy = (description) => ({ type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description });
const obj = (properties, required) => ({ type: 'object', properties, ...(required && { required }) });
const FORCE = bool('Skip the [outra-sessao] guard. Only when the user asked for it in this conversation.');
const KIND = { type: 'string', enum: ['image', 'video'], description: 'Only photos (image) or only videos (video).' };
const NAME = str('A piece of the file name, any case.');
const IDS = { type: 'array', items: { type: 'number' }, description: 'Ids from list_media.' };
const TARGET = {
  ref: num('Ref from the last snapshot (preferred).'),
  coordinate: xy('[x, y] in pixels of the LAST screenshot.'),
  device_xy: xy('[x, y] in the phone\'s own pixels (snapshot positions use these).'),
};

function hints() {
  const { config } = cfg;
  const networks = Object.keys(config.posting.networks);
  const on = networks.filter((n) => config.posting.networks[n].enabled);
  return {
    device: str(deviceHint(config)),
    from: str(phoneArgHint(config, 'The phone they are on')),
    to: str(phoneArgHint(config, 'The phone that gets them')),
    folder: str(`A piece of the folder, any case: "${config.media.album}", "DCIM/Camera", "Download", "Screenshots".`),
    pullTo: str(pullHint(config)),
    album: config.media.album,
    networks: networks.join(', '),
    networksOn: on.join(', ') || 'none',
  };
}

const TOOLS = [
  {
    name: 'status',
    description: 'Connected phones, model and Android version, screen size, awake/locked, foreground app, battery, and the screen settings that matter for unattended use; also the phones config.json lists and any problem with that file. Start here.',
    inputSchema: (h) => obj({ device: h.device }),
    async run(a) {
      const { loaded } = cfg;
      const lines = [`adb: ${adbPath()}`, `config.json: ${loaded.path}${loaded.exists ? '' : ' (não existe; valem os padrões)'}`];
      if (loaded.error) lines.push(loaded.error);
      let dev = null;
      try {
        dev = await device(a.device);
      } catch (e) {
        lines.push(e.message);
      }
      const [phones, services] = await Promise.all([phonesNow().catch(() => []), mdnsServices()]);
      const others = otherPhones(phones, services, dev);
      if (!dev) return text([...lines, ...others].join('\n'));
      const out = await dev.shell(
        'getprop ro.build.version.release; getprop ro.build.version.sdk; getprop ro.product.model; '
          + 'dumpsys battery | grep -E "^ *(level|status|USB powered|AC powered):"; '
          + 'settings get global stay_on_while_plugged_in; settings get system screen_off_timeout',
        { allowFail: true },
      );
      const [release, sdk, model, ...rest] = out.split('\n').map((l) => l.trim());
      const battery = /level: (\d+)/.exec(out)?.[1];
      const charging = /status: 2/.test(out) || /(USB|AC) powered: true/.test(out);
      const tail = rest.filter((l) => /^\d+$|^null$/.test(l));
      const [stayOn, timeout] = [tail[0], tail[1]];
      const [s, size, fg] = await Promise.all([screenState(dev), screenSize(dev), foreground(dev)]);
      const phone = phones.find((p) => p.serial === dev.serial);
      const known = cfg.phones[dev.serial];
      lines.unshift(
        `Celular: ${[known?.name, model || dev.info.model].filter(Boolean).join(' ')} (${dev.serial}), Android ${release} (SDK ${sdk})`
          + `${dev.serial === cfg.fallback ? ', o padrão' : ''}${known ? '' : ', fora do config.json'}`,
        ...(known?.role ? [`Uso (config.json): ${known.role}`] : []),
        `Ligado por ${phone ? connections(phone, services) : linkLabel(dev.info.link, services)}; em uso: ${linkLabel(dev.info.link, services)}`,
      );
      lines.push(
        `Tela: ${size.w}x${size.h}, ${s.awake ? 'ligada' : s.wake.toLowerCase()}, ${s.keyguard ? 'na tela de bloqueio' : 'sem tela de bloqueio'}`
          + `${s.locked === true ? ' (bloqueado com PIN)' : ''}`,
        `Em primeiro plano: ${fg}`,
        `Bateria: ${battery ?? '?'}%${charging ? ', carregando' : ''}`,
        `Ficar ativo enquanto carrega: ${stayOn && stayOn !== '0' ? `ligado (${stayOn})` : 'desligado'}; tela apaga em ${timeout && timeout !== 'null' ? `${Math.round(Number(timeout) / 1000)} s` : '?'}`,
        `Seta do agente: ${pointerFor(dev).state}`,
      );
      return text([...lines, ...others].join('\n'));
    },
  },
  {
    name: 'screenshot',
    description: 'Screenshot of the phone. Its pixels become the frame for coordinate in tap/swipe/zoom. width shrinks it (default 540; the phone\'s own width at most).',
    inputSchema: (h) => obj({ device: h.device, width: num('Output width in pixels (default 540).'), save: str('Also save the full PNG to this path.') }),
    async run(a) {
      const dev = await device(a.device);
      const shot = await capture(dev);
      if (a.save) writeFileSync(a.save, shot.png);
      const width = Math.max(200, Math.min(Number(a.width) || 540, shot.w));
      let data;
      let mime = 'image/jpeg';
      let fw = width;
      let fh = Math.round((shot.h * width) / shot.w / 2) * 2;
      try {
        data = await toJpeg(shot.png, width);
      } catch (e) {
        log('ffmpeg indisponível, mando o PNG:', e.message);
        data = shot.png;
        mime = 'image/png';
        fw = shot.w;
        fh = shot.h;
      }
      state.frame = { serial: dev.serial, fw, fh, dw: shot.w, dh: shot.h };
      return {
        content: [
          image(data, mime),
          { type: 'text', text: `Screenshot ${fw}x${fh} (celular ${shot.w}x${shot.h}). coordinate usa estes pixels.${a.save ? ` PNG salvo em ${a.save}.` : ''}` },
        ],
      };
    },
  },
  {
    name: 'zoom',
    description: 'Enlarge part of the screen to read small text. region is [x1, y1, x2, y2] in pixels of the last screenshot; the frame does not change.',
    inputSchema: (h) => obj({ device: h.device, region: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 }, width: num('Output width (default 900).') }, ['region']),
    async run(a) {
      const dev = await device(a.device);
      const f = state.frame;
      if (!f || f.serial !== dev.serial) throw new Error('zoom usa os pixels do último screenshot: tire um screenshot antes.');
      const [x1, y1, x2, y2] = a.region.map(Number);
      const sx = f.dw / f.fw;
      const sy = f.dh / f.fh;
      const crop = { x: Math.max(0, Math.round(x1 * sx)), y: Math.max(0, Math.round(y1 * sy)) };
      crop.w = Math.min(f.dw - crop.x, Math.round((x2 - x1) * sx));
      crop.h = Math.min(f.dh - crop.y, Math.round((y2 - y1) * sy));
      if (crop.w < 8 || crop.h < 8) throw new Error('região pequena demais.');
      const shot = await capture(dev);
      const data = await toJpeg(shot.png, Math.round(Number(a.width) || 900), crop);
      return { content: [image(data, 'image/jpeg'), { type: 'text', text: `Zoom de ${crop.w}x${crop.h} px do celular em (${crop.x}, ${crop.y}).` }] };
    },
  },
  {
    name: 'snapshot',
    description: 'Read the screen through accessibility (uiautomator): numbered refs with class, text, id, flags (tap, scroll, edit, checked, focused, disabled) and the center in phone pixels. Refs restart on every snapshot, and most taps change the screen: snapshot again before using refs. full=true includes the layouts that the compressed dump hides.',
    inputSchema: (h) => obj({ device: h.device, interactive_only: bool('Only items you can act on.'), full: bool('Uncompressed dump (more nodes).') }),
    async run(a) {
      const dev = await device(a.device);
      const tree = await readTree(dev, { full: a.full === true, interactiveOnly: a.interactive_only === true });
      keepRefs(dev, tree.listed);
      const head = `App ${tree.pkg} · tela ${tree.screen.w}x${tree.screen.h} · ${tree.listed.length} itens (posições em pixels do celular; toque por ref)`;
      return text([head, ...render(tree.nodes, tree.listed)].join('\n'));
    },
  },
  {
    name: 'find',
    description: 'Snapshot, then keep only the items whose text, description or id contains query (case-insensitive). The refs it returns are valid for tap/type.',
    inputSchema: (h) => obj({ device: h.device, query: str('Text to look for.') }, ['query']),
    async run(a) {
      const dev = await device(a.device);
      const tree = await readTree(dev);
      keepRefs(dev, tree.listed);
      const lines = render(tree.nodes, tree.listed).filter((_, i) => matches(tree.nodes, tree.listed[i], a.query));
      return text(lines.length ? lines.map((l) => l.trim()).join('\n') : `Nada com "${a.query}" na tela (app ${tree.pkg}).`);
    },
  },
  {
    name: 'tap',
    description: 'Tap a ref from the last snapshot, a point of the last screenshot (coordinate) or phone pixels (device_xy). Wakes the screen and stops with [bloqueado] on a PIN lock screen.',
    inputSchema: (h) => obj({ device: h.device, ...TARGET, force: FORCE }),
    async run(a) {
      const { dev, p } = await prepareInput(a, (d) => point(d, a));
      pointerFor(dev).mark(p);
      await dev.shell(`input tap ${p.x} ${p.y}`);
      return text(`Tocou ${p.why} em (${p.x}, ${p.y}).`);
    },
  },
  {
    name: 'long_press',
    description: 'Press and hold a ref or point (default 800 ms).',
    inputSchema: (h) => obj({ device: h.device, ...TARGET, ms: num('Hold time in ms (default 800).'), force: FORCE }),
    async run(a) {
      const { dev, p } = await prepareInput(a, (d) => point(d, a));
      const ms = Math.max(300, Math.min(Number(a.ms) || 800, 5000));
      pointerFor(dev).mark(p);
      await dev.shell(`input swipe ${p.x} ${p.y} ${p.x} ${p.y} ${ms}`);
      return text(`Segurou ${p.why} por ${ms} ms.`);
    },
  },
  {
    name: 'scroll',
    description: 'Scroll the screen, or inside a ref. direction "down" shows what is below (the finger moves up). amount is the share of the screen or element to move (0.1 to 0.9, default 0.6).',
    inputSchema: (h) => obj({
      device: h.device, direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] }, amount: num('0.1 to 0.9 (default 0.6).'), ref: num('Scroll inside this element.'), force: FORCE,
    }, ['direction']),
    async run(a) {
      const amount = Math.max(0.1, Math.min(Number(a.amount) || 0.6, 0.9));
      let m;
      const { dev } = await prepareInput(a, async (d) => {
        m = await scrollMove(d, a, amount);
        return { x: m[0], y: m[1] };
      });
      // The ring where the finger goes down, then the arrow moves with it.
      const pointer = pointerFor(dev);
      pointer.mark({ x: m[0], y: m[1] });
      pointer.drag({ x: m[2], y: m[3] }, 350);
      await dev.shell(`input swipe ${m.join(' ')} 350`);
      await sleep(400);
      return text(`Rolou para ${a.direction} (${Math.round(amount * 100)}%).`);
    },
  },
  {
    name: 'swipe',
    description: 'Drag from one point to another: from/to in pixels of the last screenshot, or from_device/to_device in phone pixels.',
    inputSchema: (h) => obj({
      device: h.device, from: xy('Start in screenshot pixels.'), to: xy('End in screenshot pixels.'), from_device: xy('Start in phone pixels.'), to_device: xy('End in phone pixels.'), ms: num('Duration (default 300).'), force: FORCE,
    }),
    async run(a) {
      let end;
      const { dev, p: start } = await prepareInput(a, async (d) => {
        const from = await point(d, a.from_device ? { device_xy: a.from_device } : { coordinate: a.from });
        end = await point(d, a.to_device ? { device_xy: a.to_device } : { coordinate: a.to });
        return from;
      });
      const ms = Math.max(50, Math.min(Number(a.ms) || 300, 5000));
      const pointer = pointerFor(dev);
      pointer.mark(start);
      pointer.drag(end, ms);
      await dev.shell(`input swipe ${start.x} ${start.y} ${end.x} ${end.y} ${ms}`);
      return text(`Arrastou de (${start.x}, ${start.y}) até (${end.x}, ${end.y}).`);
    },
  },
  {
    name: 'type',
    description: 'Type into the focused field (or tap ref first). Printable ASCII only: a line break presses Enter (newline="shift+enter" for chat apps). Other characters stop with [sem-suporte] unless ascii_fallback=true; for exact text use share_text. clear=true empties the field first. slowly=true sends one key at a time, for apps that drop keys typed in a burst.',
    inputSchema: (h) => obj({
      device: h.device,
      text: str('Text to type.'),
      ref: num('Tap this ref first.'),
      clear: bool('Select all and delete before typing.'),
      newline: { type: 'string', enum: ['enter', 'shift+enter'] },
      ascii_fallback: bool('Replace characters adb cannot type with ASCII ones.'),
      slowly: bool('One key per command, about 20 a second, for apps that lose letters typed in one burst (the Reddit app is one). Read the field back after typing.'),
      force: FORCE,
    }, ['text']),
    async run(a) {
      // With no ref the field is usually the last thing touched, so the arrow shows there.
      const tapFirst = a.ref !== undefined;
      const { dev, p } = await prepareInput(a, (d) => (tapFirst ? point(d, { ref: a.ref }) : pointerFor(d).recent()));
      if (tapFirst) {
        pointerFor(dev).mark(p);
        await dev.shell(`input tap ${p.x} ${p.y}`);
        await sleep(500);
      }
      if (a.clear) await clearField(dev);
      const typed = await typeInto(dev, a);
      return text(`Digitou ${typed.length} caracteres${typed !== a.text ? ' (com trocas para ASCII)' : ''}.`);
    },
  },
  {
    name: 'press_key',
    description: 'Press a key: back, home, enter, del, tab, escape, recents, search, wakeup, sleep, power, volume_up/down, paste, a number (KEYCODE), or a combination like "ctrl+a". repeat presses it several times.',
    inputSchema: (h) => obj({ device: h.device, key: str('Key name, keycode or combination.'), repeat: num('Times (default 1).'), long: bool('Long press.'), force: FORCE }, ['key']),
    async run(a) {
      const codes = keyCodes(a.key);
      const wakeOnly = codes.length === 1 && [224, 223, 26].includes(codes[0]);
      const dev = wakeOnly ? await device(a.device) : (await prepareInput(a)).dev;
      if (wakeOnly) claimControl(dev, a.force === true);
      const times = Math.max(1, Math.min(Number(a.repeat) || 1, 50));
      if (codes.length > 1) {
        for (let i = 0; i < times; i += 1) await dev.shell(`input keycombination ${codes.join(' ')}`);
      } else {
        await dev.shell(`input keyevent ${a.long ? '--longpress ' : ''}${Array(times).fill(codes[0]).join(' ')}`);
      }
      if (wakeOnly) state.ready = null;
      return text(`Apertou ${a.key}${times > 1 ? ` ${times}x` : ''}.`);
    },
  },
  {
    name: 'open',
    description: 'Open an app by package (e.g. com.linkedin.android) or a URL/deep link (optionally inside package). fresh=true closes the app first so it starts from its home screen.',
    inputSchema: (h) => obj({ device: h.device, package: str('App package.'), url: str('URL or deep link.'), fresh: bool('Force-stop the app first.'), force: FORCE }),
    async run(a) {
      const { dev } = await prepareInput(a);
      const pkg = a.package ? checkPackage(a.package) : null;
      if (a.fresh && pkg) await dev.shell(`am force-stop ${pkg}`);
      let out;
      if (a.url) {
        out = await dev.shell(`am start -W -a android.intent.action.VIEW -d ${shQuote(a.url)}${pkg ? ` -p ${pkg}` : ''}`, { allowFail: true, timeout: 30000 });
        if (/Error|unable to resolve/i.test(out)) throw new Error(`não abriu ${a.url}: ${out.trim().slice(0, 300)}`);
      } else if (pkg) {
        out = await dev.shell(`monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`, { allowFail: true, timeout: 30000 });
        if (/No activities found|aborted/i.test(out)) throw new Error(`[sem-app] ${pkg} não está instalado (ou não tem tela inicial).`);
      } else {
        throw new Error('Passe package ou url.');
      }
      await sleep(1500);
      return text(`Abriu ${a.url || pkg}. Em primeiro plano: ${await foreground(dev)}`);
    },
  },
  {
    name: 'list_apps',
    description: 'Installed apps (packages) whose name contains filter. system=true includes system apps.',
    inputSchema: (h) => obj({ device: h.device, filter: str('Part of the package name.'), system: bool('Include system apps.') }),
    async run(a) {
      const dev = await device(a.device);
      const out = await dev.shell(`pm list packages${a.system ? '' : ' -3'}`, { allowFail: true });
      const f = String(a.filter || '').toLowerCase();
      const pkgs = out.split('\n').map((l) => l.replace(/^package:/, '').trim()).filter((p) => p && p.toLowerCase().includes(f)).sort();
      return text(pkgs.length ? pkgs.join('\n') : 'Nenhum app com esse nome.');
    },
  },
  {
    name: 'share_text',
    description: 'Hand text to an app\'s share screen (ACTION_SEND, text/plain), keeping every character: accents, emoji, curly quotes, line breaks. With package it goes to that app (Android may ask which of its screens); activity picks one exactly. Nothing is posted: the app opens its composer with the text.',
    inputSchema: (h) => obj({
      device: h.device, text: str('The exact text.'), package: str('Target app package.'), activity: str('Exact component, e.g. com.app/.ShareActivity.'), list_targets: bool('Only list the share screens of package.'), force: FORCE,
    }),
    async run(a) {
      if (a.list_targets) {
        const dev = await device(a.device);
        const out = await dev.shell('cmd package query-activities --brief -a android.intent.action.SEND -t text/plain', { allowFail: true });
        const want = a.package ? checkPackage(a.package) : '';
        const rows = out.split('\n').map((l) => l.trim()).filter((l) => COMPONENT.test(l) && (!want || l.startsWith(`${want}/`)));
        return text(rows.length ? rows.join('\n') : `Nenhuma tela de compartilhar${want ? ` em ${want}` : ''}.`);
      }
      if (!a.text) throw new Error('Passe text.');
      const { dev } = await prepareInput(a);
      let target = '';
      if (a.activity) {
        if (!COMPONENT.test(a.activity)) throw new Error(`activity inválida: ${a.activity}`);
        target = ` -n ${a.activity}`;
      } else if (a.package) {
        target = ` -p ${checkPackage(a.package)}`;
      }
      const local = join(tmpdir(), `phone-pilot-share-${process.pid}.txt`);
      writeFileSync(local, a.text, 'utf8');
      try {
        await dev.push(local, REMOTE_SHARE);
      } finally {
        try { unlinkSync(local); } catch { /* temp file */ }
      }
      const out = await dev.shell(
        `am start -W -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "$(cat ${REMOTE_SHARE})"${target}; rm -f ${REMOTE_SHARE}`,
        { allowFail: true, timeout: 30000 },
      );
      if (/Error|unable to resolve/i.test(out)) throw new Error(`o app não aceitou o texto: ${out.trim().slice(0, 300)}`);
      await sleep(1500);
      return text(`Entregou ${[...a.text].length} caracteres à tela de compartilhar. Em primeiro plano: ${await foreground(dev)}. Confira com snapshot antes de publicar.`);
    },
  },
  {
    name: 'push_media',
    description: (h) => `Copy images or videos from this PC into the phone's gallery, album "${h.album}" (Pictures/${h.album}, Movies/${h.album}), in the given order with the last one newest, and index them so app pickers show them first. Then attach them inside the app (its photo, gallery or "+" button; the "${h.album}" album or the most recent items). Sharing a file straight into an app does not work over adb. clear=true empties the album first; remove=true only empties it, which is the cleanup after the post is out.`,
    inputSchema: (h) => obj({
      device: h.device,
      paths: { type: 'array', items: { type: 'string' }, description: 'Absolute paths on this PC, in posting order.' },
      clear: bool(`Empty the "${h.album}" album before copying.`),
      remove: bool(`Only empty the "${h.album}" album.`),
      force: FORCE,
    }),
    async run(a) {
      const files = (a.paths || []).map((p, i) => mediaFile(p, i + 1));
      if (!a.remove && !files.length) throw new Error('Passe paths (caminhos no PC) ou remove=true.');
      const dev = await device(a.device);
      claimControl(dev, a.force === true);
      if (a.clear || a.remove) await clearAlbum(dev);
      if (a.remove) return text(`Álbum ${album()} do ${phoneName(dev)} esvaziado.`);
      const lines = await pushToAlbum(dev, files);
      return text(`Copiou ${lines.length} arquivo(s) para o álbum ${album()} do ${phoneName(dev)}, o último é o mais novo:\n${lines.join('\n')}\n`
        + `No app, anexe pelo botão de foto/galeria/"+" (álbum ${album()} ou recentes), nesta ordem. Depois do post, push_media remove=true limpa o álbum.`);
    },
  },
  {
    name: 'list_media',
    description: (h) => `List the photos and videos on a phone, newest first (the order they arrived), without touching its screen: id, kind, name, size, date and folder. Filters: kind, folder (a piece of it, e.g. "${h.album}", "DCIM/Camera", "Download"), name (a piece of the file name). Pass the ids to pull_media or copy_media. It never opens the files; the user's photos are private, so do not describe them.`,
    inputSchema: (h) => obj({ device: h.device, count: num('How many (default 20, at most 500).'), kind: KIND, folder: h.folder, name: NAME }),
    async run(a) {
      const dev = await device(a.device, { warm: false });
      const count = countArg(a.count, 20, 500);
      const items = await queryMedia(dev, { kind: a.kind, folder: a.folder, name: a.name }, count);
      if (!items.length) return text(`Nenhuma foto ou vídeo no ${phoneName(dev)} com esses filtros.`);
      return text(`${items.length} no ${phoneName(dev)}, os mais novos primeiro:\n${items.map((i) => mediaLine(i, TIME_ZONE)).join('\n')}`);
    },
  },
  {
    name: 'pull_media',
    description: 'Copy photos or videos from a phone to a folder on this PC, without touching its screen: the ids from list_media, or the newest that pass the filters (count, default 1). to is the PC folder (see its default). A name already there gets " (2)", and each file keeps its date from the phone. Returns the PC paths.',
    inputSchema: (h) => obj({
      device: h.device, ids: IDS, count: num('How many of the newest, when no ids (default 1, at most 100).'), kind: KIND, folder: h.folder, name: NAME, to: h.pullTo,
    }),
    async run(a) {
      const dev = await device(a.device, { warm: false });
      const dir = a.to ? pcFolder(a.to) : defaultPullDir(phoneName(dev), { pullFolder: cfg.config.media.pullFolder, home: homedir() });
      const items = await pickMedia(dev, a);
      const started = Date.now();
      const pulled = await pullInto(pullFrom(dev), items, dir);
      const secs = Math.max(1, Math.round((Date.now() - started) / 1000));
      return text(`Copiou ${pulled.length} do ${phoneName(dev)} para ${dir} em ${secs} s:\n`
        + pulled.map(({ item, local }) => `${local} (${item.kind === 'video' ? 'vídeo' : 'foto'}, ${formatSize(item.size)})`).join('\n'));
    },
  },
  {
    name: 'copy_media',
    description: (h) => `Copy photos or videos from one phone (from) into another phone's gallery (to), album "${h.album}", the way push_media does, without touching either screen. Pick them like pull_media: ids from list_media, in posting order, or the newest that pass the filters (count, default 1), which keep their order: the newest on the source ends up newest in the album. clear=true empties the target's album first. Then attach them inside the app on that phone; push_media remove=true (with its device) empties the album after the post.`,
    inputSchema: (h) => obj({
      from: h.from,
      to: h.to,
      ids: IDS, count: num('How many of the newest, when no ids (default 1, at most 100).'), kind: KIND, folder: h.folder, name: NAME,
      clear: bool(`Empty the target phone's "${h.album}" album first.`),
      force: FORCE,
    }, ['from', 'to']),
    async run(a) {
      if (!a.from || !a.to) throw new Error('Passe from e to: o nome ou o serial de cada celular.');
      const src = await device(a.from, { warm: false });
      const dst = await device(a.to, { warm: false });
      if (src.serial === dst.serial) throw new Error(`from e to apontam para o mesmo celular (${phoneName(src)}).`);
      claimControl(dst, a.force === true);
      const items = await pickMedia(src, a);
      const lines = await copyThroughPc({
        items: idsArg(a.ids) ? items : [...items].reverse(),
        tmpRoot: tmpdir(),
        pull: pullFrom(src),
        claim: () => claimControl(dst, a.force === true),
        clear: a.clear ? () => clearAlbum(dst) : null,
        push: (pulled) => pushToAlbum(dst, pulled.map(({ item, local }, i) => mediaFile(local, i + 1, item))),
      });
      return text(`Copiou ${lines.length} do ${phoneName(src)} para o álbum ${album()} do ${phoneName(dst)}, o último é o mais novo:\n${lines.join('\n')}\n`
        + `No app do ${phoneName(dst)}, anexe pelo botão de foto/galeria/"+" (álbum ${album()} ou recentes). Depois do post, push_media remove=true com o device dele limpa o álbum.`);
    },
  },
  {
    name: 'wait_for',
    description: 'Wait until text shows up on the screen (or, with gone=true, disappears), checking the accessibility tree; with no text, just wait seconds.',
    inputSchema: (h) => obj({ device: h.device, text: str('Text to wait for.'), gone: bool('Wait for it to disappear.'), seconds: num('Timeout (default 10, max 60).') }),
    async run(a) {
      const secs = Math.max(1, Math.min(Number(a.seconds) || 10, 60));
      if (!a.text) {
        await sleep(secs * 1000);
        return text(`Esperou ${secs} s.`);
      }
      const dev = await device(a.device);
      const end = Date.now() + secs * 1000;
      while (Date.now() < end) {
        try {
          const tree = await readTree(dev);
          const hit = tree.nodes.some((n) => matches(tree.nodes, n, a.text));
          if (hit !== (a.gone === true)) {
            keepRefs(dev, tree.listed);
            return text(a.gone ? `"${a.text}" sumiu.` : `"${a.text}" apareceu (app ${tree.pkg}). Refs do snapshot atualizados.`);
          }
        } catch {
          /* the screen may be mid-animation */
        }
        await sleep(600);
      }
      throw new Error(`Depois de ${secs} s, "${a.text}" ${a.gone ? 'continua na tela' : 'não apareceu'}.`);
    },
  },
  {
    name: 'post_guide',
    description: (h) => `The guide for posting on a social network from a phone's app: which phone posts, the fallback phones and the approval rule from config.json, then the network's step-by-step. Call it before every post and follow it. Touches no phone. Networks on: ${h.networksOn}.`,
    inputSchema: (h) => obj({
      network: str(`The network: ${h.networks}.`),
      account: str('The account or page to post as, when the user names one; otherwise the one in config.json.'),
      device: str('The phone that posts, when not the one config.json names (a name or serial).'),
    }, ['network']),
    phoneless: true,
    async run(a) {
      return text(await postGuide(cfg.config, { network: a.network, account: a.account, device: a.device, home: cfg.loaded.home }));
    },
  },
  {
    name: 'batch',
    description: 'Run several of these tools in order, in one call: steps = [{"tool": "tap", "args": {...}}, ...]. Stops at the first error and says which step.',
    inputSchema: obj({
      steps: { type: 'array', items: { type: 'object', properties: { tool: { type: 'string' }, args: { type: 'object' } }, required: ['tool'] } },
    }, ['steps']),
    async run(a) {
      const content = [];
      for (const [i, step] of (a.steps || []).entries()) {
        const tool = TOOLS.find((t) => t.name === step.tool);
        if (!tool || tool.name === 'batch') throw new Error(`passo ${i + 1}: ferramenta desconhecida ${step.tool}`);
        try {
          await cue(step.tool, step.args || {});
          const r = await tool.run(step.args || {});
          for (const c of r.content) content.push(c.type === 'text' ? { type: 'text', text: `${i + 1}. ${step.tool}: ${c.text}` } : c);
        } catch (e) {
          content.push({ type: 'text', text: `${i + 1}. ${step.tool}: Erro: ${e.message}` });
          return { content, isError: true };
        }
      }
      return { content };
    },
  },
];

function listTools() {
  const h = hints();
  const at = (v) => (typeof v === 'function' ? v(h) : v);
  return TOOLS.map((t) => ({ name: t.name, description: at(t.description), inputSchema: at(t.inputSchema) }));
}

const instructions = () => buildInstructions(cfg.config, { mirror: mirrorEnabled(process.env, cfg.config), pointer: cfg.pointerOn });

// ------------------------------------------------------------------ windows, cues, the call queue
// Tools that touch or read a phone's screen. Before them, the phone's scrcpy window (lib/mirror.mjs).
const MIRROR_TOOLS = new Set(['screenshot', 'snapshot', 'find', 'tap', 'long_press', 'scroll', 'swipe', 'type', 'press_key', 'open', 'share_text', 'push_media', 'wait_for']);
const mirrors = new Set(); // windows being looked for or opened; a shell call waits for them before it exits

function mirrorTarget(dev) {
  const p = dev.info || {};
  const model = String(p.model || '').replace(/_/g, '-');
  const name = cfg.phones[dev.serial]?.name;
  return {
    serial: dev.serial,
    id: dev.id,
    ids: [dev.serial, ...(p.links || []).map((l) => l.id)],
    ports: portsForPhone(cfg.config, dev.serial),
    title: name || model || dev.serial,
    titles: [name, model].filter(Boolean),
  };
}

// scrcpy gets the server's adb by full path: a bare "adb" would find the copy beside scrcpy.exe first.
const mirrorOptions = (more = {}) => ({
  adb: findProgram(adbPath()) || adbPath(),
  scrcpy: resolveTool('scrcpy', cfg.config),
  log,
  enabled: mirrorEnabled(process.env, cfg.config),
  ...more,
});

// Does not wait for the window: the tool runs while scrcpy starts.
async function showPhones(name, args) {
  if (!mirrorEnabled(process.env, cfg.config)) return;
  let wants = [];
  if (name === 'batch') wants = (args.steps || []).filter((s) => MIRROR_TOOLS.has(s.tool)).map((s) => s.args?.device || '');
  else if (MIRROR_TOOLS.has(name)) wants = [args.device || ''];
  for (const want of new Set(wants)) {
    let dev;
    try {
      dev = await device(want);
    } catch {
      continue; // the tool itself reports the missing phone
    }
    const task = ensureMirror(mirrorTarget(dev), mirrorOptions()).catch((e) => log('scrcpy:', e.message));
    mirrors.add(task);
    task.finally(() => mirrors.delete(task));
  }
}

// `node server.mjs phones [--details]`: the phones in adb, then the configured ones heard only on the network or away.
async function phonesJson(details = false) {
  const [list, services] = await Promise.all([phonesNow(), mdnsServices()]);
  const rows = phoneSummary(list, services, { phones: cfg.phones, fallback: cfg.fallback });
  return details ? Promise.all(rows.map(async (r) => ({ ...r, ...(await readDetails(r)) }))) : rows;
}

async function readDetails(row) {
  if (row.state !== 'device' || !row.id) return { ...NO_DETAILS };
  const r = await run(adbPath(), ['-s', row.id, 'shell', detailsCommand()], { timeout: 10000 }).catch(() => null);
  return r?.code === 0 ? parseDetails(r.stdout) : { ...NO_DETAILS };
}

// `node server.mjs mirror [device]`: a click on the tray icon. device() connects over Wi-Fi when the phone
// is only announced on the network.
async function mirrorJson(want) {
  const dev = await device(want);
  const target = mirrorTarget(dev);
  const r = await ensureMirror(target, mirrorOptions({ asked: true }));
  return { ...r, title: target.title, serial: dev.serial, id: dev.id };
}

// The word beside the agent's arrow while a tool runs (lib/pointer.mjs, cueWord).
async function cue(name, args) {
  const word = cfg.pointerOn ? cueWord(name, args) : null;
  if (!word) return;
  try {
    pointerFor(await device(args.device)).say(word);
  } catch {
    /* the tool itself reports the missing phone */
  }
}

// Between tools the agent is thinking. A shell call ends its arrow instead (cli()).
function thinking() {
  if (!CLI) for (const p of pointers.values()) p.say(THINKING);
}

let queue = Promise.resolve(); // one phone action at a time; a tool that touches no phone skips the line

async function callTool(name, rawArgs) {
  const args = rawArgs || {};
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { content: [{ type: 'text', text: `Ferramenta desconhecida: ${name}` }], isError: true };
  let job;
  if (tool.phoneless) {
    job = tool.run(args);
  } else {
    job = queue.then(async () => {
      await showPhones(name, args);
      await cue(name, args);
      try {
        return await tool.run(args);
      } finally {
        thinking();
      }
    });
    queue = job.catch(() => {});
  }
  try {
    return await job;
  } catch (e) {
    // The connection in use went away (cable out, Wi-Fi gone): the next call picks again.
    if (/not found|offline|unauthorized|error: closed|no devices/i.test(e.message)) state.device = null;
    log(name, 'falhou:', e.message);
    return { content: [{ type: 'text', text: `Erro: ${e.message}` }], isError: true };
  }
}

// ------------------------------------------------------------------ MCP stdio loop
const write = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined || id === null) return;
  try {
    // The tool list carries config.json's phones; after a change the client is asked to read it again.
    if (refresh() && method !== 'tools/list' && method !== 'initialize') write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    let result;
    switch (method) {
      case 'initialize':
        result = {
          protocolVersion: params?.protocolVersion || '2025-06-18',
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'phone-pilot', version: VERSION },
          instructions: instructions(),
        };
        break;
      case 'ping':
        result = {};
        break;
      case 'tools/list':
        result = { tools: listTools() };
        break;
      case 'tools/call':
        result = await callTool(params?.name, params?.arguments || {});
        break;
      default:
        write({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
        return;
    }
    write({ jsonrpc: '2.0', id, result });
  } catch (e) {
    write({ jsonrpc: '2.0', id, error: { code: -32603, message: String(e?.message || e) } });
  }
}

// ------------------------------------------------------------------ command line
// One JSON object, or key=value pairs (PowerShell strips the double quotes inside a JSON argument).
function cliArgs(rest) {
  if (rest.length === 1 && rest[0].trim().startsWith('{')) return JSON.parse(rest[0]);
  const args = {};
  for (const pair of rest) {
    const i = pair.indexOf('=');
    if (i <= 0) throw new Error(`argumento sem "=": ${pair}`);
    const value = pair.slice(i + 1);
    try {
      args[pair.slice(0, i)] = /^(-?\d+(\.\d+)?|true|false|\[.*\])$/.test(value) ? JSON.parse(value) : value;
    } catch {
      args[pair.slice(0, i)] = value;
    }
  }
  return args;
}

const printJson = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

// For scripts: JSON on stdout, errors too ({ status: 'erro', error }, exit code 1).
async function jsonCommand(produce) {
  loadCliState();
  try {
    const out = await produce();
    printJson(out);
    if (out.status && !['aberta', 'abriu'].includes(out.status)) process.exitCode = 1;
  } catch (e) {
    printJson({ status: 'erro', error: e.message });
    process.exitCode = 1;
  }
  saveCliSerials();
}

async function cli() {
  refresh();
  const rest = process.argv.slice(3);
  if (COMMAND === 'list') {
    for (const t of listTools()) process.stdout.write(`${t.name}: ${t.description}\n`);
    return;
  }
  if (COMMAND === 'id') {
    // The adb id of a phone's connection right now, for scrcpy --serial: `node server.mjs id [celular]`.
    loadCliState();
    try {
      process.stdout.write(`${(await device(rest[0])).id}\n`);
    } catch (e) {
      process.stderr.write(`${e.message}\n`);
      process.exitCode = 1;
    }
    saveCliSerials();
    return;
  }
  if (COMMAND === 'phones') return jsonCommand(() => phonesJson(rest.includes('--details')));
  if (COMMAND === 'mirror') return jsonCommand(() => mirrorJson(rest[0]));
  if (COMMAND === 'doctor') {
    return jsonCommand(() => doctorReport({ loaded: cfg.loaded, version: VERSION, run, listPhones: () => phonesJson(false) }));
  }
  const [name, ...pairs] = rest;
  loadCliState();
  const r = await callTool(name, cliArgs(pairs));
  await Promise.all([...pointers.values()].map((p) => p.close({ hold: true })));
  await Promise.allSettled([...mirrors]);
  saveCliState();
  for (const c of r.content) {
    if (c.type === 'text') process.stdout.write(`${c.text}\n`);
    else {
      const ext = c.mimeType === 'image/png' ? 'png' : 'jpg';
      const path = join(tmpdir(), `phone-pilot-${Date.now()}.${ext}`);
      writeFileSync(path, Buffer.from(c.data, 'base64'));
      process.stdout.write(`[imagem] ${path}\n`);
    }
  }
  process.exitCode = r.isError ? 1 : 0;
}

if (CLI) {
  cli().catch((e) => {
    process.stderr.write(`${e.stack || e}\n`);
    process.exitCode = 2;
  });
} else {
  const inFlight = new Set();
  const rl = createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    const body = line.replace(/^\uFEFF/, '').trim();
    if (!body) return;
    let msg;
    try {
      msg = JSON.parse(body);
    } catch {
      log('JSON inválido do cliente');
      return;
    }
    const job = handle(msg).finally(() => inFlight.delete(job));
    inFlight.add(job);
  });
  // Answer what is still running before leaving, so a closed stdin does not drop a reply. Then tell each
  // phone's arrow to quit: on exit Node kills its adb children, and a killed arrow cannot clean up after itself.
  rl.on('close', () => Promise.allSettled([...inFlight])
    .then(() => Promise.allSettled([...pointers.values()].map((p) => p.close())))
    .then(() => process.exit(0)));
}
