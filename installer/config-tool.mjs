// Edits config.json for the installer. Windows PowerShell 5.1 mangles JSON (a one-item array comes back as a
// scalar, and quotes inside an argument never reach a native program), so every change goes through here.
// Writes indented JSON, UTF-8 without BOM, and keeps keys it does not know.
//
//   node config-tool.mjs init <config> [--adb P] [--scrcpy P]
//   node config-tool.mjs add-phone <config> --serial S [--name N] [--model M] [--manufacturer X] [--android V] [--use U] [--default]
//   node config-tool.mjs remove-phone <config> --serial S
//   node config-tool.mjs set <config> <a.b.c> (--string V | --bool true|false | --number N | --list a,b | --json J)
//   node config-tool.mjs unset <config> <a.b.c>    removes the key, so the default applies again
//   node config-tool.mjs get <config> <a.b.c>      effective value (defaults filled in), as JSON
//   node config-tool.mjs show <config>             the whole effective config, as JSON

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_NETWORKS, DEFAULT_SCHEDULER, normalizeConfig, portsFor } from '../server/lib/config.mjs';

const OFF_BY_DEFAULT = new Set(['tiktok', 'youtube']);

// What a new config.json holds: every option a person may want to change, without the per-app details
// (package, share screen) that only matter when an app changes.
export function template() {
  return {
    version: 1,
    adb: '',
    scrcpy: '',
    ffmpeg: '',
    phones: [],
    mirror: { enabled: true },
    pointer: { enabled: true },
    media: { pullFolder: '', album: 'Claude' },
    posting: {
      throughPhone: true,
      needsApproval: true,
      phone: '',
      fallbackPhones: [],
      networks: Object.fromEntries(Object.keys(DEFAULT_NETWORKS).map((n) => [n, { enabled: !OFF_BY_DEFAULT.has(n), account: '' }])),
      scheduler: { ...DEFAULT_SCHEDULER, activeHours: { ...DEFAULT_SCHEDULER.activeHours } },
    },
  };
}

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function deepMerge(base, over) {
  if (!isPlain(base) || !isPlain(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = k in base ? deepMerge(base[k], v) : v;
  return out;
}

export function readRaw(path) {
  if (!existsSync(path)) return {};
  const t = readFileSync(path, 'utf8').replace(/^﻿/, '');
  if (!t.trim()) return {};
  const raw = JSON.parse(t);
  if (!isPlain(raw)) throw new Error(`${path} não é um objeto JSON.`);
  return raw;
}

export function writeRaw(path, raw) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
  renameSync(tmp, path);
}

export function initConfig(raw, { adb, scrcpy } = {}) {
  const out = deepMerge(template(), raw);
  if (adb !== undefined) out.adb = adb;
  if (scrcpy !== undefined) out.scrcpy = scrcpy;
  out.version = 1;
  return out;
}

// Adds a phone or updates the one with the same serial. A new phone gets the first free scrcpy port range;
// with `makeDefault`, or when no phone is the default yet, it becomes the default.
export function addPhone(raw, phone) {
  const serial = String(phone.serial || '').trim();
  if (!serial) throw new Error('Falta o serial do celular.');
  const phones = Array.isArray(raw.phones) ? raw.phones.map((p) => ({ ...p })) : [];
  let entry = phones.find((p) => p && p.serial === serial);
  if (!entry) {
    entry = { serial };
    phones.push(entry);
  }
  for (const k of ['name', 'model', 'manufacturer', 'android', 'use']) {
    if (phone[k] !== undefined && String(phone[k]).trim() !== '') entry[k] = String(phone[k]).trim();
  }
  if (!entry.name) entry.name = entry.model || serial;
  if (!/^\d+:\d+$/.test(entry.ports || '')) {
    const used = new Set(phones.filter((p) => p !== entry).map((p) => p.ports));
    let i = 0;
    while (used.has(portsFor(i))) i += 1;
    entry.ports = portsFor(i);
  }
  const hasDefault = phones.some((p) => p !== entry && p.default === true);
  if (phone.makeDefault || (!hasDefault && entry.default !== true)) {
    for (const p of phones) p.default = p === entry;
  } else if (entry.default === undefined) {
    entry.default = false;
  }
  return { ...raw, phones };
}

export function removePhone(raw, serial) {
  const phones = (Array.isArray(raw.phones) ? raw.phones : []).filter((p) => p && p.serial !== serial);
  if (phones.length && !phones.some((p) => p.default === true)) phones[0] = { ...phones[0], default: true };
  return { ...raw, phones };
}

export function setPath(raw, dotted, value) {
  const keys = dotted.split('.').filter(Boolean);
  if (!keys.length) throw new Error('Chave vazia.');
  const out = structuredClone(raw);
  let node = out;
  for (const k of keys.slice(0, -1)) {
    if (!isPlain(node[k])) node[k] = {};
    node = node[k];
  }
  node[keys.at(-1)] = value;
  return out;
}

// Windows PowerShell 5.1 cannot pass an empty argument to a program, so clearing a value is a removal.
export function unsetPath(raw, dotted) {
  const keys = dotted.split('.').filter(Boolean);
  if (!keys.length) throw new Error('Chave vazia.');
  const out = structuredClone(raw);
  let node = out;
  for (const k of keys.slice(0, -1)) {
    if (!isPlain(node[k])) return out;
    node = node[k];
  }
  delete node[keys.at(-1)];
  return out;
}

export function getPath(obj, dotted) {
  return dotted.split('.').filter(Boolean).reduce((node, k) => (node === undefined || node === null ? undefined : node[k]), obj);
}

export function parseValue(flags) {
  if ('string' in flags) return String(flags.string);
  if ('bool' in flags) {
    if (!/^(true|false)$/i.test(flags.bool)) throw new Error(`--bool espera true ou false, não "${flags.bool}".`);
    return /^true$/i.test(flags.bool);
  }
  if ('number' in flags) {
    const n = Number(flags.number);
    if (!Number.isFinite(n)) throw new Error(`--number espera um número, não "${flags.number}".`);
    return n;
  }
  if ('list' in flags) return String(flags.list).split(',').map((s) => s.trim()).filter(Boolean);
  if ('json' in flags) return JSON.parse(flags.json);
  throw new Error('Diga o valor com --string, --bool, --number, --list ou --json.');
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) { positional.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (key === 'default') { flags.default = true; continue; }
    if (next === undefined) throw new Error(`Falta o valor de --${key}.`);
    flags[key] = next;
    i += 1;
  }
  return { positional, flags };
}

export function run(argv) {
  const { positional, flags } = parseArgs(argv);
  const [command, file, key] = positional;
  if (!command || !file) throw new Error('Uso: config-tool.mjs <init|add-phone|remove-phone|set|unset|get|show> <config.json> ...');
  const path = resolve(file);
  const raw = readRaw(path);
  switch (command) {
    case 'init':
      writeRaw(path, initConfig(raw, { adb: flags.adb, scrcpy: flags.scrcpy }));
      return '';
    case 'add-phone':
      writeRaw(path, addPhone(raw, { ...flags, makeDefault: flags.default === true }));
      return JSON.stringify(normalizeConfig(readRaw(path)).phones.find((p) => p.serial === flags.serial));
    case 'remove-phone':
      writeRaw(path, removePhone(raw, flags.serial));
      return '';
    case 'set':
      if (!key) throw new Error('Falta a chave, como posting.scheduler.enabled.');
      writeRaw(path, setPath(raw, key, parseValue(flags)));
      return '';
    case 'unset':
      if (!key) throw new Error('Falta a chave, como posting.phone.');
      writeRaw(path, unsetPath(raw, key));
      return '';
    case 'get': {
      const value = getPath(normalizeConfig(raw), key || '');
      return JSON.stringify(value === undefined ? null : value);
    }
    case 'show':
      return JSON.stringify(normalizeConfig(raw), null, 2);
    default:
      throw new Error(`Comando desconhecido: ${command}.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const out = run(process.argv.slice(2));
    if (out) process.stdout.write(`${out}\n`);
  } catch (e) {
    process.stderr.write(`config-tool: ${e.message}\n`);
    process.exit(1);
  }
}
