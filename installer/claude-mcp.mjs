// Reads Claude Code's MCP server entries straight from its config files, because `claude mcp get` and
// `claude mcp list` start every server to check it. Changes still go through `claude mcp add/remove`.
//
//   node claude-mcp.mjs get --name N --scope user|local|project [--cwd DIR] [--home DIR] [--config FILE]
//   → {"exists":false} or {"exists":true,"scope":"user","entry":{...},"ours":true}
//
// `ours` is true when the entry runs this installation's server (BORGES_ANDROID_HOME or the server path).

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function userConfigPath(env = process.env) {
  return env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(homedir(), '.claude.json');
}

const readJson = (file) => {
  if (!existsSync(file)) return {};
  const text = readFileSync(file, 'utf8').replace(/^﻿/, '');
  return text.trim() ? JSON.parse(text) : {};
};

const samePath = (a, b) => normPath(a) === normPath(b);
const normPath = (p) => resolve(String(p || '')).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

export function findEntry({ name, scope, cwd = process.cwd(), config = userConfigPath() }) {
  if (scope === 'project') return readJson(join(cwd, '.mcp.json')).mcpServers?.[name];
  const cfg = readJson(config);
  if (scope === 'user') return cfg.mcpServers?.[name];
  if (scope === 'local') {
    const key = Object.keys(cfg.projects || {}).find((k) => samePath(k, cwd));
    return key ? cfg.projects[key].mcpServers?.[name] : undefined;
  }
  throw new Error(`Escopo desconhecido: ${scope}. Use user, local ou project.`);
}

export function isOurs(entry, home) {
  if (!entry || !home) return false;
  if (entry.env?.BORGES_ANDROID_HOME && samePath(entry.env.BORGES_ANDROID_HOME, home)) return true;
  const server = join(home, 'app', 'server', 'server.mjs');
  return (entry.args || []).some((a) => samePath(a, server));
}

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      flags[argv[i].slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return flags;
}

export function run(argv, env = process.env) {
  const [command, ...rest] = argv;
  if (command !== 'get') throw new Error('Uso: claude-mcp.mjs get --name N --scope user|local|project [--cwd DIR] [--home DIR] [--config FILE]');
  const f = parseArgs(rest);
  if (!f.name || !f.scope) throw new Error('Faltam --name e --scope.');
  const entry = findEntry({ name: f.name, scope: f.scope, cwd: f.cwd || process.cwd(), config: f.config || userConfigPath(env) });
  if (!entry) return JSON.stringify({ exists: false });
  return JSON.stringify({ exists: true, scope: f.scope, entry, ours: isOurs(entry, f.home) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.stdout.write(`${run(process.argv.slice(2))}\n`);
  } catch (e) {
    process.stderr.write(`claude-mcp: ${e.message}\n`);
    process.exit(1);
  }
}
