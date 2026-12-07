// The agent's arrow on the phone: a purple arrow with a short word beside it ("tocando", "digitando",
// "pensando"...), so the user sees on the phone and in scrcpy where each touch lands and what the agent is doing.
// cursor/phone-pilot-cursor.jar draws it. The server copies it to /data/local/tmp and runs it as the shell user, the
// way scrcpy runs its server (app_process, no app to install). It draws layers above every app: touches go through
// them, the accessibility tree does not see them, and they go away with the process. Screenshots taken for the
// agent hide the arrow first (settle). Commands are JSON lines on the process's stdin (cursor/src/phonepilot/Cursor.java).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOCAL_JAR = join(dirname(fileURLToPath(import.meta.url)), '..', 'cursor', 'phone-pilot-cursor.jar');
export const THINKING = 'pensando';
export const HOLD_MS = 400; // a shell call keeps the arrow this long after its last touch, so the ring shows
const READY_MS = 6000;
const RETRY_MS = 5 * 60 * 1000;
const RECENT_MS = 60 * 1000;
const ON = /^(1|on|true|yes|ligad[oa])$/i;
const OFF = /^(0|off|false|no|desligad[oa])$/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The promise's value, or fallback after ms. The timer is cleared, so a shell call never waits on it to exit.
function within(promise, ms, fallback = null) {
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r(fallback), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// The word beside the arrow while a tool runs. Between tools the arrow says THINKING.
const CUES = {
  tap: 'tocando', long_press: 'segurando', swipe: 'arrastando', scroll: 'rolando', type: 'digitando',
  press_key: 'apertando', open: 'abrindo', share_text: 'compartilhando', push_media: 'copiando',
  snapshot: 'lendo', find: 'lendo', screenshot: 'olhando', zoom: 'olhando', wait_for: 'esperando',
};

export function cueWord(tool, args = {}) {
  if (tool === 'press_key' && /^\s*back\s*$/i.test(String(args?.key ?? ''))) return 'voltando';
  return CUES[tool] || null;
}

// PHONE_PILOT_POINTER says on or off when set. Otherwise pointer.enabled in config.json turns it off, and a
// caller that names itself in PHONE_PILOT_OWNER is a scheduled job (the poster): nobody watches it and its
// steps must not get slower, so it gets the arrow only with PHONE_PILOT_POINTER=on.
export function pointerEnabled(env = process.env, config = null) {
  const v = String(env.PHONE_PILOT_POINTER ?? '').trim();
  if (ON.test(v)) return true;
  if (OFF.test(v)) return false;
  if (config?.pointer?.enabled === false) return false;
  return !String(env.PHONE_PILOT_OWNER ?? '').trim();
}

// The jar's name on the phone carries its hash, so a rebuilt jar is copied again and an old one never runs.
export function remoteJar(bytes = readFileSync(LOCAL_JAR)) {
  return `/data/local/tmp/phone-pilot-cursor-${createHash('sha1').update(bytes).digest('hex').slice(0, 10)}.jar`;
}

// One shell line: prints "missing" and stops when the jar is not on the phone yet.
export function startCommand(remote) {
  return `[ -f ${remote} ] || { echo missing; exit 3; }; CLASSPATH=${remote} exec app_process / phonepilot.Cursor`;
}

// Removes the jars of older builds.
export function cleanupCommand(remote) {
  return `ls /data/local/tmp/phone-pilot-cursor*.jar 2>/dev/null | grep -v -x -F ${remote} | xargs rm -f`;
}

export class Pointer {
  // open(): the adb process running startCommand() on the phone. install(): copies the jar there.
  constructor({ open, install = null, log = () => {}, enabled = true, idleMs = 0, waitMs = 700, readyMs = READY_MS, last = null }) {
    Object.assign(this, { open, install, log, enabled, idleMs, waitMs, readyMs, last });
    this.proc = null; // the program on the phone, once it said it is drawing
    this.info = null; // its ready message (density, anchor)
    this.starting = null;
    this.failedAt = 0;
    this.why = '';
    this.word = '';
    this.placed = false; // the arrow has a position on the phone (it shows from the first aim on)
    this.lastTouch = 0;
    this.n = 0;
    this.waiters = new Map();
    this.idleTimer = null;
  }

  get usable() {
    return this.enabled && Date.now() - this.failedAt > RETRY_MS;
  }

  get state() {
    if (!this.enabled) return 'desligada (pointer.enabled no config.json, PHONE_PILOT_POINTER=off, ou tarefa agendada com PHONE_PILOT_OWNER)';
    if (!this.usable) return `indisponível agora (${this.why})`;
    if (this.info?.anchor === 'a11y') return 'ligada, seta roxa com rótulo (camada de acessibilidade: aparece também no scrcpy)';
    if (this.info) return 'ligada, seta roxa com rótulo';
    return 'ligada';
  }

  // The MCP server starts the program as soon as it talks to the phone, so the first touch does not wait for it.
  warm() {
    if (this.usable) this.start().catch(() => {});
  }

  start() {
    if (this.proc) return Promise.resolve(this.proc);
    if (!this.starting) this.starting = this.launch().finally(() => { this.starting = null; });
    return this.starting;
  }

  async launch() {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const r = await this.spawnOnce();
      if (r !== 'missing') return r;
      if (attempt > 0 || !this.install) break;
      try {
        await this.install();
      } catch (e) {
        return this.fail(`não consegui copiar o programa da seta: ${e.message}`);
      }
    }
    return this.fail('o programa da seta não está no celular');
  }

  spawnOnce() {
    return new Promise((resolve) => {
      let proc;
      try {
        proc = this.open();
      } catch (e) {
        resolve(this.fail(e.message));
        return;
      }
      if (!proc) {
        resolve(null);
        return;
      }
      let settled = false;
      const done = (v) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(v);
      };
      const timer = setTimeout(() => {
        done(this.fail(`o programa da seta não respondeu em ${this.readyMs / 1000} s`));
        proc.kill();
      }, this.readyMs);
      let buf = '';
      proc.stdout.on('data', (d) => {
        buf += d;
        for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line === 'missing') {
            done('missing');
            continue;
          }
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            if (line) this.log('seta:', line.slice(0, 200));
            continue;
          }
          if (msg.ready) {
            Object.assign(this, { proc, info: msg, placed: false });
            this.touch();
            done(proc);
          } else if (msg.error) {
            done(this.fail(msg.error));
          } else if (msg.id !== undefined) {
            this.answer(msg.id);
          } else if (msg.warn) {
            this.log('seta:', msg.warn);
          }
        }
      });
      proc.stderr?.on('data', (d) => {
        const s = String(d).trim();
        if (s) this.log('seta:', s.slice(0, 200));
      });
      proc.stdin?.on('error', () => {});
      proc.on('error', (e) => done(this.fail(e.message)));
      proc.on('close', (code) => {
        if (this.proc === proc) {
          Object.assign(this, { proc: null, info: null, placed: false });
          clearTimeout(this.idleTimer);
        }
        for (const answered of this.waiters.values()) answered(false);
        this.waiters.clear();
        if (!settled) done(code === 3 ? 'missing' : this.fail(`o programa da seta saiu (código ${code})`));
      });
    });
  }

  fail(why) {
    this.failedAt = Date.now();
    this.why = why;
    this.log('seta indisponível:', why);
    return null;
  }

  touch() {
    if (!this.idleMs) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.close(), this.idleMs);
    this.idleTimer.unref?.();
  }

  // Resolves true once the phone answers, false after waitMs or when the program is gone.
  send(cmd, waitMs = 0) {
    const proc = this.proc;
    if (!proc?.stdin?.writable) return Promise.resolve(false);
    this.touch();
    if (waitMs > 0) cmd.id = String((this.n += 1));
    proc.stdin.write(`${JSON.stringify(cmd)}\n`);
    if (waitMs <= 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(cmd.id);
        resolve(false);
      }, waitMs);
      this.waiters.set(cmd.id, (ok = true) => {
        clearTimeout(timer);
        resolve(ok);
      });
    });
  }

  answer(id) {
    const answered = this.waiters.get(id);
    this.waiters.delete(id);
    answered?.();
  }

  // The word beside the arrow. Before the first touch there is no arrow yet, and the word waits for it.
  say(word) {
    if (!this.enabled || word === this.word) return;
    this.word = word;
    if (this.placed) this.send({ op: 'label', label: word });
  }

  // Glides the arrow to p and resolves once it is there, never later than waitMs, the start included.
  async aim(p) {
    if (!this.usable || !p) return;
    const deadline = Date.now() + this.waitMs;
    const proc = await within(this.start(), this.waitMs);
    if (!proc || proc !== this.proc) return;
    const cmd = { op: 'go', x: p.x, y: p.y, label: this.word };
    const from = this.placed ? null : this.recent();
    if (from && (from.x !== p.x || from.y !== p.y)) Object.assign(cmd, { fx: from.x, fy: from.y });
    this.placed = true;
    this.last = { x: p.x, y: p.y, at: Date.now() };
    await this.send(cmd, Math.max(1, deadline - Date.now()));
  }

  // The ring of a touch at p.
  mark(p) {
    if (!this.placed || !p) return;
    this.lastTouch = Date.now();
    this.send({ op: 'click', x: p.x, y: p.y });
  }

  // Moves the arrow to p over ms, alongside a swipe's finger.
  drag(p, ms) {
    if (!this.placed || !p) return;
    this.last = { x: p.x, y: p.y, at: Date.now() };
    this.send({ op: 'go', x: p.x, y: p.y, ms, label: this.word });
  }

  // Before a screenshot for the agent: the arrow leaves the screen, and this resolves once it is gone.
  // reveal (or the next say or aim) brings it back.
  async settle() {
    if (!this.placed || !this.proc) return false;
    return this.send({ op: 'hide' }, this.waitMs);
  }

  reveal() {
    if (this.placed) this.send({ op: 'show' });
  }

  // Where the arrow stood, if it was there in the last minute (a shell call starts from there).
  recent(maxAgeMs = RECENT_MS) {
    const l = this.last;
    return l && Date.now() - l.at < maxAgeMs ? { x: l.x, y: l.y } : null;
  }

  // Ends the program on the phone, and its layers with it. hold: a shell call lets the last ring show first.
  async close({ hold = false } = {}) {
    clearTimeout(this.idleTimer);
    if (this.starting) await within(this.starting, this.readyMs);
    const proc = this.proc;
    if (!proc) return;
    if (hold) {
      const left = this.lastTouch + HOLD_MS - Date.now();
      if (left > 0) await sleep(left);
    }
    const closed = new Promise((r) => proc.once('close', r));
    proc.stdin.end(`${JSON.stringify({ op: 'bye' })}\n`);
    await within(closed, 1500);
    if (this.proc === proc) {
      proc.kill();
      Object.assign(this, { proc: null, info: null, placed: false });
    }
  }
}
