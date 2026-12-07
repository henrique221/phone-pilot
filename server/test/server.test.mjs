// The server as a client sees it: over MCP stdio and from the command line. adb, scrcpy and ffmpeg point to
// files that do not exist, and the window and the arrow are off, so nothing here can reach a phone.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));
const VERSION = readFileSync(fileURLToPath(new URL('../../VERSION', import.meta.url)), 'utf8').trim();
const A = 'R5CT11111111';
const B = 'XM0TEST00001';

function fakeHome(config) {
  const home = mkdtempSync(join(tmpdir(), 'phone-pilot-servidor-'));
  if (config) writeFileSync(join(home, 'config.json'), JSON.stringify(config));
  mkdirSync(join(home, 'recipes'));
  writeFileSync(join(home, 'recipes', 'linkedin.md'), '# Post on {{network}}\nPhone: {{phone}}\nLast: {{final_step}}\n');
  return home;
}

const clean = (home) => rmSync(home, { recursive: true, force: true, maxRetries: 10 });
const missing = (home, exe) => join(home, 'sem-programas', exe);

function envFor(home) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^PHONE_PILOT_/i.test(key)) delete env[key];
  return {
    ...env,
    PHONE_PILOT_HOME: home,
    PHONE_PILOT_ADB: missing(home, 'adb.exe'),
    PHONE_PILOT_SCRCPY: missing(home, 'scrcpy.exe'),
    PHONE_PILOT_FFMPEG: missing(home, 'ffmpeg.exe'),
    PHONE_PILOT_MIRROR: 'off',
    PHONE_PILOT_POINTER: 'off',
  };
}

function cli(home, ...args) {
  return spawnSync(process.execPath, [SERVER, ...args], { env: envFor(home), encoding: 'utf8', windowsHide: true, timeout: 30000 });
}

// A minimal MCP client: one JSON message per line each way.
function mcp(home) {
  const child = spawn(process.execPath, [SERVER], { env: envFor(home), windowsHide: true });
  const messages = [];
  const waiting = new Set();
  let buffer = '';
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  child.stdout.on('data', (d) => {
    buffer += d;
    for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (line) messages.push(JSON.parse(line));
    }
    for (const check of [...waiting]) check();
  });
  const waitFor = (match) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(check);
      reject(new Error(`no answer in 10 s; stderr: ${stderr}`));
    }, 10000);
    function check() {
      const hit = messages.find(match);
      if (!hit) return;
      clearTimeout(timer);
      waiting.delete(check);
      resolve(hit);
    }
    waiting.add(check);
    check();
  });
  let next = 0;
  return {
    messages,
    async request(method, params = {}) {
      const id = (next += 1);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      const reply = await waitFor((m) => m.id === id);
      if (reply.error) throw new Error(reply.error.message);
      return reply.result;
    },
    async close() {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.stdin.end();
      await exited;
    },
  };
}

const deviceOf = (tools, name) => tools.find((t) => t.name === name).inputSchema.properties.device.description;

test('MCP: the instructions and the tools follow config.json, and a change tells the client to list them again', async () => {
  const home = fakeHome({ phones: [{ serial: A, name: 'Galaxy A55' }] });
  const server = mcp(home);
  try {
    const init = await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '0' } });
    assert.deepEqual(init.serverInfo, { name: 'phone-pilot', version: VERSION });
    assert.deepEqual(init.capabilities, { tools: { listChanged: true } });
    assert.match(init.instructions, /Phones in config\.json: "Galaxy A55" \(device="R5CT11111111"\), the default/);
    assert.ok(!/purple arrow|scrcpy/.test(init.instructions), 'the arrow and the window are off');

    let { tools } = await server.request('tools/list');
    const names = tools.map((t) => t.name);
    for (const name of ['status', 'screenshot', 'snapshot', 'tap', 'type', 'share_text', 'push_media', 'list_media', 'pull_media', 'copy_media', 'post_guide', 'batch']) {
      assert.ok(names.includes(name), name);
    }
    assert.match(deviceOf(tools, 'tap'), /^Which phone\. Leave it out for "Galaxy A55", the default\./);
    assert.deepEqual(tools.find((t) => t.name === 'post_guide').inputSchema.required, ['network']);
    assert.ok(!/undefined|\[object /.test(JSON.stringify(tools)), 'every description is filled in');

    writeFileSync(join(home, 'config.json'), JSON.stringify({ phones: [{ serial: B, name: 'Moto de testes' }, { serial: A, name: 'Galaxy A55' }], media: { album: 'Posts' } }));
    await server.request('ping');
    assert.ok(server.messages.some((m) => m.method === 'notifications/tools/list_changed'));
    ({ tools } = await server.request('tools/list'));
    assert.match(deviceOf(tools, 'tap'), /^Which phone\. Leave it out for "Moto de testes", the default\. Others in config\.json: "Galaxy A55"/);
    assert.match(tools.find((t) => t.name === 'list_media').inputSchema.properties.folder.description, /"Posts"/);
  } finally {
    await server.close();
    clean(home);
  }
});

test('MCP: post_guide answers without a phone; an unknown tool or a network that is off is an error', async () => {
  const home = fakeHome({ phones: [{ serial: A, name: 'Galaxy A55' }], posting: { networks: { tiktok: { enabled: false } } } });
  const server = mcp(home);
  try {
    await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '0' } });
    const guide = await server.request('tools/call', { name: 'post_guide', arguments: { network: 'linkedin' } });
    assert.equal(guide.isError, undefined);
    assert.match(guide.content[0].text, /^Posting policy \(config\.json\):\n- Phone: "Galaxy A55" \(device="R5CT11111111"\)\./);
    assert.ok(guide.content[0].text.includes('Phone: R5CT11111111 (pass device="R5CT11111111" on every tool call)'));

    const off = await server.request('tools/call', { name: 'post_guide', arguments: { network: 'tiktok' } });
    assert.equal(off.isError, true);
    assert.match(off.content[0].text, /^Erro: \[sem-rede\] TikTok está desligada no config\.json/);

    const unknown = await server.request('tools/call', { name: 'nada', arguments: {} });
    assert.deepEqual(unknown, { content: [{ type: 'text', text: 'Ferramenta desconhecida: nada' }], isError: true });
  } finally {
    await server.close();
    clean(home);
  }
});

test('CLI doctor: one JSON object and exit 0, even with no adb and a broken config.json', () => {
  const home = fakeHome();
  try {
    writeFileSync(join(home, 'config.json'), '{ "phones": [');
    const r = cli(home, 'doctor');
    assert.equal(r.status, 0, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(report), ['server', 'node', 'home', 'config', 'adb', 'scrcpy', 'ffmpeg', 'phones']);
    assert.deepEqual(report.server, { version: VERSION });
    assert.deepEqual(report.node, { version: process.versions.node, ok: true });
    assert.equal(report.home, home);
    assert.equal(report.config.path, join(home, 'config.json'));
    assert.equal(report.config.exists, true);
    assert.match(report.config.error, /^config\.json inválido/);
    assert.deepEqual(report.adb, { path: missing(home, 'adb.exe'), found: false, version: '', error: `${missing(home, 'adb.exe')} não encontrado` });
    assert.equal(report.scrcpy.found, false);
    assert.deepEqual(report.phones, { configured: 0, inAdb: 0, ready: 0, list: [], error: 'sem adb, não dá para ver os celulares' });
  } finally {
    clean(home);
  }
});

test('CLI phones without adb: { status: "erro", error } and exit 1', () => {
  const home = fakeHome();
  try {
    for (const args of [['phones'], ['phones', '--details']]) {
      const r = cli(home, ...args);
      assert.equal(r.status, 1, r.stderr);
      assert.deepEqual(JSON.parse(r.stdout), { status: 'erro', error: `${missing(home, 'adb.exe')} não encontrado` });
    }
  } finally {
    clean(home);
  }
});

test('CLI list and call: post_guide from a shell, with the shell state kept in <home>\\state', () => {
  const home = fakeHome({ phones: [{ serial: A, name: 'Galaxy A55' }] });
  try {
    const list = cli(home, 'list');
    assert.equal(list.status, 0, list.stderr);
    assert.match(list.stdout, /^post_guide: The guide for posting on a social network/m);

    const call = cli(home, 'call', 'post_guide', 'network=linkedin');
    assert.equal(call.status, 0, call.stderr);
    assert.match(call.stdout, /^Posting policy \(config\.json\):/);
    assert.ok(call.stdout.includes('# Post on LinkedIn'));
    assert.ok(existsSync(join(home, 'state', 'cli.json')));

    const bad = cli(home, 'call', 'post_guide', 'network=orkut');
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /^Erro: \[sem-rede\] Rede desconhecida: "orkut"/);
  } finally {
    clean(home);
  }
});
