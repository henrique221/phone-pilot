import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findEntry, isOurs, run, userConfigPath } from '../claude-mcp.mjs';

const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ba-claude-'));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
};

const entry = (home) => ({ type: 'stdio', command: 'C:\\Program Files\\nodejs\\node.exe', args: [join(home, 'app', 'server', 'server.mjs')], env: { PHONE_PILOT_HOME: home } });

test('userConfigPath follows CLAUDE_CONFIG_DIR', () => {
  assert.equal(userConfigPath({ CLAUDE_CONFIG_DIR: 'C:\\cfg' }), join('C:\\cfg', '.claude.json'));
});

test('findEntry reads the user, local and project scopes', () => {
  const t = temp();
  try {
    const home = join(t.dir, 'home');
    const project = join(t.dir, 'proj');
    const config = join(t.dir, '.claude.json');
    writeFileSync(config, JSON.stringify({
      mcpServers: { 'phone-pilot': entry(home) },
      projects: { [project.replace(/\\/g, '/')]: { mcpServers: { 'phone-pilot': { command: 'node', args: ['x.mjs'] } } } },
    }));
    assert.equal(findEntry({ name: 'phone-pilot', scope: 'user', config }).env.PHONE_PILOT_HOME, home);
    assert.deepEqual(findEntry({ name: 'phone-pilot', scope: 'local', cwd: project, config }).args, ['x.mjs']);
    assert.equal(findEntry({ name: 'phone-pilot', scope: 'project', cwd: project, config }), undefined);
    assert.equal(findEntry({ name: 'outro', scope: 'user', config }), undefined);
  } finally {
    t.done();
  }
});

test('isOurs: by PHONE_PILOT_HOME or by the server path, case and slashes ignored', () => {
  const home = 'C:\\Users\\Voce\\.phone-pilot';
  assert.equal(isOurs(entry(home), home.toLowerCase()), true);
  assert.equal(isOurs({ command: 'node', args: ['C:/Users/Voce/.phone-pilot/app/server/server.mjs'] }, home), true);
  assert.equal(isOurs({ command: 'node', args: ['C:\\outro\\server.mjs'] }, home), false);
  assert.equal(isOurs(undefined, home), false);
});

test('run get: JSON for a missing file, a missing entry and a found one', () => {
  const t = temp();
  try {
    const config = join(t.dir, 'nada.json');
    assert.deepEqual(JSON.parse(run(['get', '--name', 'phone-pilot', '--scope', 'user', '--config', config])), { exists: false });
    const home = join(t.dir, 'home');
    writeFileSync(join(t.dir, '.mcp.json'), `\uFEFF${JSON.stringify({ mcpServers: { 'phone-pilot': entry(home) } })}`);
    const out = JSON.parse(run(['get', '--name', 'phone-pilot', '--scope', 'project', '--cwd', t.dir, '--home', home]));
    assert.equal(out.exists, true);
    assert.equal(out.ours, true);
    assert.throws(() => run(['get', '--name', 'x', '--scope', 'global']), /Escopo/);
  } finally {
    t.done();
  }
});
