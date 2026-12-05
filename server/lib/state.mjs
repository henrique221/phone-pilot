// Files the server shares with other copies of itself (state\) and its logs (logs\), inside the install folder
// (docs/arquitetura.md). Each folder is made when a file in it is first asked for.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { logsDir, stateDir } from './config.mjs';

export const fileSafe = (s) => String(s).replace(/[^\w.-]/g, '_');

function inside(dir, name) {
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    // the read or write that follows reports it
  }
  return join(dir, name);
}

export const statePath = (name, env = process.env) => inside(stateDir(env), name);
export const logPath = (name, env = process.env) => inside(logsDir(env), name);

// Who acted on a phone in the last 30 s, for the [outra-sessao] guard.
export const ownerFile = (serial, env) => statePath(`owner-${fileSafe(serial)}.json`, env);
// Each phone's scrcpy window (pid, where it was) and the lock taken while one opens.
export const scrcpyStateFile = (env) => statePath('scrcpy.json', env);
export const scrcpyLockFile = (serial, env) => statePath(`scrcpy-${fileSafe(serial)}.lock`, env);
export const scrcpyLogFile = (serial, env) => logPath(`scrcpy-${fileSafe(serial)}.log`, env);
// Refs and the screenshot frame between shell calls (`node server.mjs call ...`).
export const cliStateFile = (env) => statePath('cli.json', env);
// Written by the tray icon: where each phone's window sits now.
export const trayStateFile = (env = process.env) => join(stateDir(env), 'tray.json');
