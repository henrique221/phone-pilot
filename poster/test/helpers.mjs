// Shared test fixtures: a throwaway home folder with a config.json, posts in its queue, and a fake claude runner.
// No test starts claude, adb or a phone.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// Local time, inside the default active hours (09:00 to 22:00).
export const NOW = new Date(2026, 11, 5, 10, 0, 0);
export const minutes = (n, from = NOW) => new Date(from.getTime() + n * 60000);

export function baseConfig() {
  return {
    phones: [
      { serial: 'PHONE0001', name: 'Principal', default: true },
      { serial: 'PHONE0002', name: 'Reserva' },
    ],
    media: { album: 'Claude' },
    posting: {
      phone: '',
      fallbackPhones: [],
      networks: {
        linkedin: { enabled: true, account: 'Página Teste' },
        x: { enabled: true },
        threads: { enabled: true },
        facebook: { enabled: false },
        instagram: { enabled: true },
        tiktok: { enabled: true },
        youtube: { enabled: true },
      },
      scheduler: {
        enabled: true,
        mode: 'publish',
        everyMinutes: 10,
        activeHours: { from: '09:00', to: '22:00' },
        minMinutesBetweenPosts: 60,
        maxPostsPerDay: 5,
        maxAttempts: 3,
        model: 'sonnet',
        timeoutSeconds: 720,
      },
    },
  };
}

// A home folder; change(config) edits the config before it is written.
export function makeHome(change = () => {}) {
  const home = mkdtempSync(join(tmpdir(), 'phone-pilot-poster-test-'));
  const config = baseConfig();
  change(config);
  writeFileSync(join(home, 'config.json'), JSON.stringify(config, null, 2), 'utf8');
  mkdirSync(join(home, 'posts', 'queue'), { recursive: true });
  writeFileSync(join(home, 'server.mjs'), '// stand-in for the MCP server\n', 'utf8');
  return home;
}

export const queueDir = (home) => join(home, 'posts', 'queue');
export const cleanup = (home) => rmSync(home, { recursive: true, force: true });

export function writeFile(path, content, mtime) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, typeof content === 'string' ? 'utf8' : undefined);
  if (mtime) utimesSync(path, mtime, mtime);
  return path;
}

// A Markdown post in the queue. fields: { network, account, when, media }.
export function writePost(home, name, fields, text, mtime = minutes(-120)) {
  const lines = ['---'];
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) lines.push(`${k}:`, ...v.map((x) => `  - ${x}`));
    else lines.push(`${k}: ${v}`);
  }
  lines.push('---', text, '');
  return writeFile(join(queueDir(home), name), lines.join('\n'), mtime);
}

export function readLines(path) {
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

// What claude prints with --output-format json and --json-schema.
export const answer = (status, detail = 'ok') => ({
  code: 0,
  stdout: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { status, detail } }),
  stderr: '',
  timedOut: false,
  error: '',
});

// Answers in order (the last one repeats) and remembers every call, with the MCP config it was given.
export function fakeRunner(...answers) {
  const calls = [];
  const runner = async (call) => {
    const mcpPath = call.args[call.args.indexOf('--mcp-config') + 1];
    calls.push({ ...call, mcp: JSON.parse(readFileSync(mcpPath, 'utf8')) });
    const next = answers.length > 1 ? answers.shift() : answers[0];
    return typeof next === 'function' ? next(call) : next;
  };
  runner.calls = calls;
  return runner;
}

// deps for runRound/main: the fake runner, a fixed clock, no real claude or server.
export function deps(home, runner, extra = {}) {
  const out = [];
  return {
    env: { PHONE_PILOT_HOME: home, ANTHROPIC_API_KEY: 'sk-test-not-real' },
    now: () => NOW,
    runner,
    findClaude: () => 'C:\\Tools\\claude.exe',
    node: 'C:\\Tools\\node.exe',
    server: join(home, 'server.mjs'),
    pidAlive: () => false,
    out: (s) => out.push(s),
    printed: out,
    ...extra,
  };
}
