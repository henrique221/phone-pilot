import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { test } from 'node:test';
import { normalizeConfig } from '../lib/config.mjs';
import {
  HOLD_MS, Pointer, THINKING, cleanupCommand, cueWord, pointerEnabled, remoteJar, startCommand,
} from '../lib/pointer.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Stands in for `adb shell <startCommand>`: the cursor program on the phone. It says it is ready (or that its
// jar is missing, or why it cannot draw), records each command and answers the ones with an id: a glide after
// glideMs, anything else at once. bye or the end of stdin ends it.
function fakeCursor({ missing = false, ready = true, error = null, glideMs = 20, answer = true } = {}) {
  const child = new EventEmitter();
  child.commands = [];
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  const out = (msg) => child.stdout.destroyed || child.stdout.write(`${typeof msg === 'string' ? msg : JSON.stringify(msg)}\n`);
  let gone = false;
  const exit = (code) => {
    if (gone) return;
    gone = true;
    setImmediate(() => child.emit('close', code));
  };
  let buf = '';
  child.stdin = new Writable({
    write(chunk, _enc, cb) {
      buf += chunk;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const cmd = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        child.commands.push(cmd);
        if (cmd.op === 'bye') exit(0);
        else if (cmd.id !== undefined && answer) setTimeout(() => gone || out({ id: cmd.id }), cmd.op === 'go' ? glideMs : 5);
      }
      cb();
    },
    final(cb) {
      child.ended = true;
      exit(0);
      cb();
    },
  });
  child.kill = () => exit(null);
  setImmediate(() => {
    if (missing) {
      out('missing');
      exit(3);
    } else if (error) {
      out({ error });
      exit(2);
    } else if (ready) {
      out({ ready: true, v: '3', density: 2.8125, w: 1080, h: 2316, anchor: 'a11y' });
    }
  });
  return child;
}

// fakes: how each program started in turn behaves (the last one repeats).
function pointer({ fakes = [], ...opts } = {}) {
  const children = [];
  let installs = 0;
  const p = new Pointer({
    open: () => {
      const c = fakeCursor(fakes[children.length] || fakes.at(-1) || {});
      children.push(c);
      return c;
    },
    install: async () => {
      installs += 1;
    },
    waitMs: 300,
    readyMs: 400,
    ...opts,
  });
  return { p, children, installs: () => installs };
}

const ops = (child) => child.commands.map((c) => c.op);

test('on for sessions, off for a scheduled job unless asked for', () => {
  assert.equal(pointerEnabled({}), true);
  assert.equal(pointerEnabled({ BORGES_ANDROID_POINTER: 'talvez' }), true);
  assert.equal(pointerEnabled({ BORGES_ANDROID_OWNER: ' ' }), true);
  assert.equal(pointerEnabled({ BORGES_ANDROID_OWNER: 'poster' }), false);
  for (const on of ['on', 'ON', '1', 'true', 'ligado', ' ligada ']) {
    assert.equal(pointerEnabled({ BORGES_ANDROID_OWNER: 'poster', BORGES_ANDROID_POINTER: on }), true);
  }
  for (const off of ['off', 'OFF', '0', 'false', 'desligado']) assert.equal(pointerEnabled({ BORGES_ANDROID_POINTER: off }), false);
});

test('pointer.enabled in config.json turns the arrow off; BORGES_ANDROID_POINTER wins over it', () => {
  const on = normalizeConfig({});
  const off = normalizeConfig({ pointer: { enabled: false } });
  assert.equal(pointerEnabled({}, on), true);
  assert.equal(pointerEnabled({}, off), false);
  assert.equal(pointerEnabled({ BORGES_ANDROID_POINTER: 'on' }, off), true);
  assert.equal(pointerEnabled({ BORGES_ANDROID_POINTER: 'off' }, on), false);
  assert.equal(pointerEnabled({ BORGES_ANDROID_OWNER: 'poster' }, on), false);
});

test('the jar on the phone is named by its hash, and the start line says when it is missing', () => {
  const one = remoteJar(Buffer.from('one'));
  assert.match(one, /^\/data\/local\/tmp\/borges-cursor-[0-9a-f]{10}\.jar$/);
  assert.equal(one, remoteJar(Buffer.from('one')));
  assert.notEqual(one, remoteJar(Buffer.from('two')));
  assert.match(remoteJar(), /^\/data\/local\/tmp\/borges-cursor-[0-9a-f]{10}\.jar$/); // the built jar
  const start = startCommand(one);
  assert.ok(start.startsWith(`[ -f ${one} ] || { echo missing; exit 3; };`), start);
  assert.ok(start.endsWith(`CLASSPATH=${one} exec app_process / borges.Cursor`), start);
  assert.ok(cleanupCommand(one).includes(`grep -v -x -F ${one} | xargs rm -f`));
});

test('each tool has a short word, back says voltando, and tools that do not act have none', () => {
  assert.equal(THINKING, 'pensando');
  assert.equal(cueWord('tap'), 'tocando');
  assert.equal(cueWord('type', { text: 'oi' }), 'digitando');
  assert.equal(cueWord('press_key', { key: ' Back ' }), 'voltando');
  assert.equal(cueWord('press_key', { key: 'home' }), 'apertando');
  assert.equal(cueWord('press_key'), 'apertando');
  for (const none of ['status', 'list_apps', 'batch', 'nope']) assert.equal(cueWord(none), null);
  const tools = ['tap', 'long_press', 'swipe', 'scroll', 'type', 'press_key', 'open', 'share_text', 'push_media', 'snapshot', 'find', 'screenshot', 'zoom', 'wait_for'];
  for (const t of tools) assert.ok(cueWord(t).length <= 14, `${t}: ${cueWord(t)}`);
});

test('aim starts the program, glides with the current word and waits for the arrival', async () => {
  const { p, children } = pointer({ fakes: [{ glideMs: 80 }] });
  p.say('tocando');
  assert.equal(children.length, 0, 'a word alone never starts the program');
  const t0 = Date.now();
  await p.aim({ x: 300, y: 600 });
  assert.ok(Date.now() - t0 >= 70, 'the touch waits for the arrow');
  const [go] = children[0].commands;
  assert.deepEqual({ op: go.op, x: go.x, y: go.y, label: go.label, fx: go.fx }, { op: 'go', x: 300, y: 600, label: 'tocando', fx: undefined });
  assert.ok(go.id);
  assert.equal(p.placed, true);
  assert.deepEqual(p.recent(), { x: 300, y: 600 });
  assert.match(p.state, /ligada.*acessibilidade/);
  await p.close();
});

test('the word goes to the phone only when it changes, once the arrow is there', async () => {
  const { p, children } = pointer();
  await p.aim({ x: 10, y: 20 });
  p.say('lendo');
  p.say('lendo');
  p.say(THINKING);
  await sleep(10);
  assert.deepEqual(children[0].commands.filter((c) => c.op === 'label').map((c) => c.label), ['lendo', 'pensando']);
  await p.close();
});

test('a new program starts the arrow where the last one left it', async () => {
  const { p, children } = pointer({ last: { x: 100, y: 200, at: Date.now() - 1000 } });
  await p.aim({ x: 500, y: 900 });
  const [go] = children[0].commands;
  assert.deepEqual([go.fx, go.fy, go.x, go.y], [100, 200, 500, 900]);
  await p.close();
});

test('a touch rings, and a swipe drags the arrow along without waiting', async () => {
  const { p, children } = pointer();
  await p.aim({ x: 500, y: 1800 });
  p.mark({ x: 500, y: 1800 });
  p.drag({ x: 500, y: 600 }, 350);
  await sleep(10);
  const [, click, drag] = children[0].commands;
  assert.deepEqual(click, { op: 'click', x: 500, y: 1800 });
  assert.deepEqual({ op: drag.op, x: drag.x, y: drag.y, ms: drag.ms, id: drag.id }, { op: 'go', x: 500, y: 600, ms: 350, id: undefined });
  assert.deepEqual(p.recent(), { x: 500, y: 600 });
  await p.close();
});

test('a ring or a drag before the arrow is there does nothing', () => {
  const { p, children } = pointer();
  p.mark({ x: 1, y: 1 });
  p.drag({ x: 2, y: 2 }, 100);
  p.reveal();
  assert.equal(children.length, 0);
});

test('a screenshot hides the arrow and waits until it is gone; reveal brings it back', async () => {
  const { p, children } = pointer();
  assert.equal(await p.settle(), false, 'nothing on screen yet');
  await p.aim({ x: 300, y: 600 });
  assert.equal(await p.settle(), true);
  p.reveal();
  await sleep(10);
  assert.deepEqual(ops(children[0]), ['go', 'hide', 'show']);
  await p.close();
});

test('a missing jar is copied once and the program started again', async () => {
  const { p, children, installs } = pointer({ fakes: [{ missing: true }, {}] });
  await p.aim({ x: 1, y: 2 });
  assert.equal(installs(), 1);
  assert.equal(children.length, 2);
  assert.equal(children[1].commands[0].op, 'go');
  await p.close();
});

test('a jar that cannot be copied, or is still missing, leaves the arrow off', async () => {
  const broken = pointer({ fakes: [{ missing: true }], install: async () => { throw new Error('no space'); } });
  await broken.p.aim({ x: 1, y: 2 });
  assert.match(broken.p.state, /não consegui copiar.*no space/);
  const still = pointer({ fakes: [{ missing: true }] });
  await still.p.aim({ x: 1, y: 2 });
  assert.equal(still.installs(), 1);
  assert.match(still.p.state, /não está no celular/);
});

test('a phone where the program cannot draw goes on without the arrow for a while', async () => {
  const { p, children } = pointer({ fakes: [{ error: 'Unknown pid' }] });
  const t0 = Date.now();
  await p.aim({ x: 1, y: 2 });
  assert.ok(Date.now() - t0 < 250);
  assert.equal(p.usable, false);
  assert.match(p.state, /indisponível agora \(Unknown pid\)/);
  await p.aim({ x: 3, y: 4 });
  p.warm();
  assert.equal(children.length, 1, 'no new try right away');
});

test('an aim never waits longer than waitMs, the start included', async () => {
  for (const fake of [{ ready: false }, { answer: false }]) {
    const { p } = pointer({ fakes: [fake] });
    const t0 = Date.now();
    await p.aim({ x: 1, y: 2 });
    const took = Date.now() - t0;
    assert.ok(took >= 280 && took < 600, `${JSON.stringify(fake)}: aim took ${took} ms`);
    await p.close();
  }
});

test('a glide cut short by the program ending does not hold up the touch', async () => {
  const { p, children } = pointer({ fakes: [{ glideMs: 5000 }], waitMs: 3000 });
  const t0 = Date.now();
  const aiming = p.aim({ x: 1, y: 2 });
  setTimeout(() => children[0].kill(), 60);
  await aiming;
  assert.ok(Date.now() - t0 < 500);
  assert.equal(p.proc, null);
  assert.equal(p.placed, false);
});

test('when the program ends on its own, the next aim starts it again from the same spot', async () => {
  const { p, children } = pointer();
  await p.aim({ x: 300, y: 600 });
  children[0].kill();
  await sleep(10);
  assert.equal(p.proc, null);
  assert.equal(p.usable, true);
  await p.aim({ x: 400, y: 700 });
  assert.equal(children.length, 2);
  const [go] = children[1].commands;
  assert.deepEqual([go.fx, go.fy, go.x, go.y], [300, 600, 400, 700]);
  await p.close();
});

test('close says bye and ends the pipe; with hold it lets the last ring show first', async () => {
  const quick = pointer();
  await quick.p.aim({ x: 300, y: 600 });
  quick.p.mark({ x: 300, y: 600 });
  let t0 = Date.now();
  await quick.p.close();
  assert.ok(Date.now() - t0 < 150);
  assert.equal(ops(quick.children[0]).at(-1), 'bye');
  assert.equal(quick.children[0].ended, true);
  assert.equal(quick.p.proc, null);
  assert.equal(quick.p.placed, false);

  const held = pointer();
  await held.p.aim({ x: 300, y: 600 });
  held.p.mark({ x: 300, y: 600 });
  t0 = Date.now();
  await held.p.close({ hold: true });
  const took = Date.now() - t0;
  assert.ok(took >= HOLD_MS - 30 && took < HOLD_MS + 300, `close took ${took} ms`);
});

test('close waits for a program still starting, so none is left running', async () => {
  const { p, children } = pointer({ fakes: [{ glideMs: 20 }] });
  p.warm();
  await p.close();
  assert.equal(children.length, 1);
  assert.equal(ops(children[0]).at(-1), 'bye');
  assert.equal(p.proc, null);
});

test('after idleMs without commands the program ends', async () => {
  const { p, children } = pointer({ idleMs: 100 });
  await p.aim({ x: 1, y: 2 });
  await sleep(250);
  assert.equal(p.proc, null);
  assert.equal(ops(children[0]).at(-1), 'bye');
});

test('warm starts the program before the first touch, without drawing anything', async () => {
  const { p, children } = pointer();
  p.warm();
  await sleep(20);
  assert.ok(p.proc);
  assert.deepEqual(children[0].commands, []);
  await p.close();
});

test('switched off, it never starts the program', async () => {
  const { p, children } = pointer({ enabled: false });
  p.warm();
  p.say('tocando');
  await p.aim({ x: 1, y: 1 });
  p.mark({ x: 1, y: 1 });
  assert.equal(await p.settle(), false);
  await p.close();
  assert.equal(children.length, 0);
  assert.match(p.state, /desligada/);
});

test('recent forgets an old position', () => {
  const p = new Pointer({ open: () => null, last: { x: 1, y: 2, at: Date.now() - 120000 } });
  assert.equal(p.recent(), null);
});
