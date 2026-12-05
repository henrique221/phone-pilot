// adb process helpers. One Device per phone; every call is a fresh adb client process.
// Which adb and ffmpeg: the server sets them from config.json (resolveTool in config.mjs), again whenever the file
// changes. Every program that talks to the phones must use the same adb: an adb of another version kills the
// running adb server, which drops every adb user on the PC at once. Some programs (Camo Studio, Immersed) ship
// older copies of their own.
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { delimiter, extname, join } from 'node:path';
import { parseDevices, parseMdns } from './devices.mjs';

const tools = { adb: 'adb', ffmpeg: 'ffmpeg' };

export function useTools({ adb, ffmpeg } = {}) {
  if (adb) tools.adb = adb;
  if (ffmpeg) tools.ffmpeg = ffmpeg;
}

export const adbPath = () => tools.adb;
export const ffmpegPath = () => tools.ffmpeg;

const isFile = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

// The file a program path names: the path itself when it has a folder in it, or for a bare name ("adb") the first
// match in the PATH. Windows gets .exe and .com only: Node does not start .bat or .cmd files without a shell.
// null when there is none.
export function findProgram(path, env = process.env, { exists = isFile, platform = process.platform } = {}) {
  const p = String(path ?? '').trim();
  if (!p) return null;
  if (/[\\/]/.test(p)) return exists(p) ? p : null;
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
  const endings = platform === 'win32' && !extname(p) ? ['.exe', '.com'] : [''];
  for (const dir of String(key ? env[key] : '').split(platform === 'win32' ? ';' : delimiter).filter(Boolean)) {
    for (const ending of endings) {
      const file = join(dir.replace(/^"|"$/g, ''), `${p}${ending}`);
      if (exists(file)) return file;
    }
  }
  return null;
}

export function run(cmd, args, { input, timeout = 20000, binary = false } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true });
    } catch (e) {
      reject(e);
      return;
    }
    const out = [];
    const err = [];
    let timer;
    let grace;
    let killed = false;
    const settle = (fn, value) => {
      clearTimeout(timer);
      clearTimeout(grace);
      fn(value);
    };
    const timedOut = () => new Error(`${cmd.split(/[\\/]/).pop()} ${args.slice(0, 4).join(' ')} passou de ${timeout} ms sem terminar`);
    // A timeout settles only once the program is gone (5 s at most): adb pull holds its target file until then,
    // and the caller deletes that partial file right away.
    timer = setTimeout(() => {
      killed = true;
      if (child.exitCode !== null || child.signalCode !== null) {
        settle(reject, timedOut());
        return;
      }
      child.kill();
      grace = setTimeout(() => settle(reject, timedOut()), 5000);
    }, timeout);
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('exit', () => {
      if (killed) settle(reject, timedOut());
    });
    child.on('error', (e) => settle(reject, killed ? timedOut() : e.code === 'ENOENT' ? new Error(`${cmd} não encontrado`) : e));
    child.on('close', (code) => {
      if (killed) {
        settle(reject, timedOut());
        return;
      }
      const stdout = Buffer.concat(out);
      settle(resolve, { code, stdout: binary ? stdout : stdout.toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// One entry per adb connection (lib/devices.mjs groups them into phones).
export async function listDevices() {
  const r = await run(adbPath(), ['devices', '-l'], { timeout: 15000 });
  if (r.code !== 0) throw new Error(`adb devices falhou: ${(r.stderr || r.stdout).trim()}`);
  return parseDevices(r.stdout);
}

// Phones announcing wireless debugging on the network, and pairing screens left open.
export async function mdnsServices() {
  const r = await run(adbPath(), ['mdns', 'services'], { timeout: 8000 }).catch(() => null);
  return r?.code === 0 ? parseMdns(r.stdout) : [];
}

export async function connect(address) {
  const r = await run(adbPath(), ['connect', address], { timeout: 10000 }).catch((e) => ({ code: -1, stdout: '', stderr: e.message }));
  const out = `${r.stdout}${r.stderr}`.trim();
  return { ok: /^(already )?connected to/m.test(out), out };
}

export class Device {
  // phone: { serial, link: { id, transport }, model, ... } from lib/devices.mjs.
  constructor(phone) {
    this.use(phone);
  }

  // The same phone can move from USB to Wi-Fi and back; whoever holds this object follows it.
  use(phone) {
    this.info = phone;
    this.serial = phone.serial;
    this.id = phone.link?.id || phone.serial; // what goes after adb -s
    this.transport = phone.link?.transport || 'usb';
  }

  adb(args, opts) {
    return run(adbPath(), ['-s', this.id, ...args], opts);
  }

  // A long-lived adb process fed through stdin (the agent's arrow runs `app_process` this way, lib/pointer.mjs).
  stream(args) {
    return spawn(adbPath(), ['-s', this.id, ...args], { windowsHide: true });
  }

  async shell(cmd, { allowFail = false, timeout = 20000 } = {}) {
    const r = await this.adb(['shell', cmd], { timeout });
    const stdout = r.stdout.replace(/\r\n/g, '\n');
    if (r.code !== 0 && !allowFail) {
      throw new Error(`adb shell falhou (código ${r.code}): ${(r.stderr || stdout).trim().slice(0, 400)}`);
    }
    return stdout;
  }

  async execOut(cmd, { timeout = 20000 } = {}) {
    const r = await this.adb(['exec-out', cmd], { timeout, binary: true });
    if (r.code !== 0) throw new Error(`adb exec-out falhou (código ${r.code}): ${r.stderr.trim().slice(0, 400)}`);
    return r.stdout;
  }

  async push(local, remote, { timeout = 30000 } = {}) {
    const r = await this.adb(['push', local, remote], { timeout });
    if (r.code !== 0) throw new Error(`adb push falhou: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
  }

  // -a keeps the phone's file date on the PC copy.
  async pull(remote, local, { timeout = 30000 } = {}) {
    const r = await this.adb(['pull', '-a', remote, local], { timeout });
    if (r.code !== 0) throw new Error(`adb pull falhou: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
  }
}
