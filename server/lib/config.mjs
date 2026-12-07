// Where phone-pilot lives on this PC and what its config.json says. Every component reads the same file:
// the MCP server, the scheduled poster and (through ConvertFrom-Json) the tray icon. Reading only; the
// installer writes it. A missing or broken file never stops the server: it runs on defaults and status says why.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CONFIG_VERSION = 1;

// Apps whose post screen takes text through Android's share screen (share_text), checked on Android 13 and 16.
// Instagram, TikTok and YouTube have none: their caption is typed in the app, so printable ASCII only.
export const DEFAULT_NETWORKS = {
  linkedin: { label: 'LinkedIn', package: 'com.linkedin.android', shareActivity: 'com.linkedin.android/.publishing.sharing.SharingDeepLinkActivity', asciiCaptionOnly: false },
  x: { label: 'X', package: 'com.twitter.android', shareActivity: 'com.twitter.android/com.twitter.composer.ComposerActivity', asciiCaptionOnly: false },
  threads: { label: 'Threads', package: 'com.instagram.barcelona', shareActivity: 'com.instagram.barcelona/.handleractivity.BarcelonaShareHandlerActivity', asciiCaptionOnly: false },
  facebook: { label: 'Facebook', package: 'com.facebook.katana', shareActivity: 'com.facebook.katana/com.facebook.composer.shareintent.ImplicitShareIntentHandlerDefaultAlias', asciiCaptionOnly: false },
  instagram: { label: 'Instagram', package: 'com.instagram.android', shareActivity: '', asciiCaptionOnly: true },
  tiktok: { label: 'TikTok', package: 'com.zhiliaoapp.musically', shareActivity: '', asciiCaptionOnly: true },
  youtube: { label: 'YouTube', package: 'com.google.android.youtube', shareActivity: '', asciiCaptionOnly: true },
};

export const DEFAULT_SCHEDULER = {
  enabled: false,
  mode: 'rehearse',
  everyMinutes: 10,
  activeHours: { from: '09:00', to: '22:00' },
  minMinutesBetweenPosts: 60,
  maxPostsPerDay: 5,
  maxAttempts: 3,
  model: 'sonnet',
  timeoutSeconds: 720,
};

export const homeDir = (env = process.env) => env.PHONE_PILOT_HOME || join(homedir(), '.phone-pilot');
export const configPath = (env = process.env) => env.PHONE_PILOT_CONFIG || join(homeDir(env), 'config.json');
export const stateDir = (env = process.env) => join(homeDir(env), 'state');
export const logsDir = (env = process.env) => join(homeDir(env), 'logs');
export const postsDir = (env = process.env) => join(homeDir(env), 'posts');

// scrcpy --port range for the phone at this position in the list. Two windows that start together on one range
// can swap streams (scrcpy sets SO_REUSEADDR and Windows then lets both listen), so each phone gets its own.
export const portsFor = (index) => `${27183 + index * 10}:${27183 + index * 10 + 9}`;

const text = (v) => (v === undefined || v === null ? '' : String(v).trim());
const flag = (v, fallback) => (typeof v === 'boolean' ? v : fallback);
const num = (v, fallback, min = 0) => (Number.isFinite(Number(v)) && Number(v) >= min ? Number(v) : fallback);
const hhmm = (v, fallback) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(text(v)) ? text(v) : fallback);

function normalizePhones(list) {
  const seen = new Set();
  const used = new Set();
  const phones = [];
  for (const p of Array.isArray(list) ? list : []) {
    const serial = text(p?.serial);
    if (!serial || seen.has(serial)) continue;
    seen.add(serial);
    const ports = /^\d+:\d+$/.test(text(p.ports)) && !used.has(text(p.ports)) ? text(p.ports) : null;
    if (ports) used.add(ports);
    phones.push({
      serial,
      name: text(p.name) || text(p.model) || serial,
      model: text(p.model),
      manufacturer: text(p.manufacturer),
      android: text(p.android),
      ports,
      default: p.default === true,
      use: text(p.use),
    });
  }
  // A phone without a valid range of its own gets the first free one.
  let next = 0;
  for (const p of phones) {
    if (p.ports) continue;
    while (used.has(portsFor(next))) next += 1;
    p.ports = portsFor(next);
    used.add(p.ports);
  }
  // At most one default; with phones listed and none marked, the first one.
  const first = phones.findIndex((p) => p.default);
  phones.forEach((p, i) => { p.default = first >= 0 ? i === first : i === 0; });
  return phones;
}

function normalizeNetworks(raw) {
  const out = {};
  const names = new Set([...Object.keys(DEFAULT_NETWORKS), ...Object.keys(raw && typeof raw === 'object' ? raw : {})]);
  for (const name of names) {
    const base = DEFAULT_NETWORKS[name] || { label: name, package: '', shareActivity: '', asciiCaptionOnly: true };
    const n = (raw && raw[name]) || {};
    out[name] = {
      label: text(n.label) || base.label,
      enabled: flag(n.enabled, Boolean(DEFAULT_NETWORKS[name])),
      account: text(n.account),
      package: text(n.package) || base.package,
      shareActivity: n.shareActivity === undefined ? base.shareActivity : text(n.shareActivity),
      asciiCaptionOnly: flag(n.asciiCaptionOnly, base.asciiCaptionOnly),
      recipe: text(n.recipe),
    };
  }
  return out;
}

function normalizeScheduler(raw = {}) {
  const d = DEFAULT_SCHEDULER;
  return {
    enabled: flag(raw.enabled, d.enabled),
    mode: raw.mode === 'publish' ? 'publish' : 'rehearse',
    everyMinutes: num(raw.everyMinutes, d.everyMinutes, 1),
    activeHours: { from: hhmm(raw.activeHours?.from, d.activeHours.from), to: hhmm(raw.activeHours?.to, d.activeHours.to) },
    minMinutesBetweenPosts: num(raw.minMinutesBetweenPosts, d.minMinutesBetweenPosts),
    maxPostsPerDay: num(raw.maxPostsPerDay, d.maxPostsPerDay, 1),
    maxAttempts: num(raw.maxAttempts, d.maxAttempts, 1),
    model: text(raw.model) || d.model,
    timeoutSeconds: num(raw.timeoutSeconds, d.timeoutSeconds, 60),
  };
}

export function normalizeConfig(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const posting = r.posting && typeof r.posting === 'object' ? r.posting : {};
  return {
    version: CONFIG_VERSION,
    adb: text(r.adb),
    scrcpy: text(r.scrcpy),
    ffmpeg: text(r.ffmpeg),
    phones: normalizePhones(r.phones),
    mirror: { enabled: flag(r.mirror?.enabled, true) },
    pointer: { enabled: flag(r.pointer?.enabled, true) },
    media: { pullFolder: text(r.media?.pullFolder), album: text(r.media?.album).replace(/[\\/:*?"<>|]/g, '') || 'Claude' },
    posting: {
      throughPhone: flag(posting.throughPhone, true),
      needsApproval: flag(posting.needsApproval, true),
      phone: text(posting.phone),
      fallbackPhones: (Array.isArray(posting.fallbackPhones) ? posting.fallbackPhones : []).map(text).filter(Boolean),
      networks: normalizeNetworks(posting.networks),
      scheduler: normalizeScheduler(posting.scheduler),
    },
  };
}

// { config, path, home, exists, error }. Never throws: a broken file gives the defaults and an error to report.
export function loadConfig(env = process.env) {
  const path = configPath(env);
  const home = homeDir(env);
  if (!existsSync(path)) return { config: normalizeConfig({}), path, home, exists: false, error: '' };
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
    return { config: normalizeConfig(raw), path, home, exists: true, error: '' };
  } catch (e) {
    return { config: normalizeConfig({}), path, home, exists: true, error: `config.json inválido (${e.message}); usando o padrão.` };
  }
}

// The shape lib/devices.mjs works with: { [serial]: { name, role, ports } }, in the config's order.
export function phonesTable(config) {
  return Object.fromEntries(config.phones.map((p) => [p.serial, { name: p.name, role: p.use, ports: p.ports, model: p.model }]));
}

// '' when no phone is configured: then a tool without `device` takes the only phone in adb.
export const defaultSerial = (config) => config.phones.find((p) => p.default)?.serial || '';

// The phone a name points to ("Galaxy A55", a piece of it, or a serial), among the configured ones.
export function findConfiguredPhone(config, want) {
  const w = text(want).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!w) return null;
  const hits = config.phones.filter((p) => p.serial.toLowerCase() === w || p.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(w));
  return hits.length === 1 ? hits[0] : null;
}

// adb, scrcpy and ffmpeg: the environment variable, then config.json, then the copy the installer put in
// <home>\tools, then the PATH. `exists` lets the caller check without searching again.
export function resolveTool(tool, config, env = process.env, exists = existsSync) {
  const home = homeDir(env);
  const table = {
    adb: { envVar: 'PHONE_PILOT_ADB', bundled: join(home, 'tools', 'platform-tools', 'adb.exe'), bare: 'adb' },
    scrcpy: { envVar: 'PHONE_PILOT_SCRCPY', bundled: join(home, 'tools', 'scrcpy', 'scrcpy.exe'), bare: 'scrcpy' },
    ffmpeg: { envVar: 'PHONE_PILOT_FFMPEG', bundled: join(env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'), bare: 'ffmpeg' },
  }[tool];
  if (!table) throw new Error(`resolveTool: ${tool}?`);
  if (text(env[table.envVar])) return text(env[table.envVar]);
  if (text(config?.[tool]) && exists(text(config[tool]))) return text(config[tool]);
  if (exists(table.bundled)) return table.bundled;
  return table.bare;
}

const spread = (s) => [...String(s)].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
const range = (ports) => {
  const [a, b] = String(ports).split(':').map(Number);
  return [Math.min(a, b), Math.max(a, b)];
};

// The scrcpy --port range of a phone: its own from config.json, or, for a phone that is not listed, a range picked
// from its serial (so every process picks the same one), far from the listed ranges and overlapping none of them.
export function portsForPhone(config, serial) {
  const listed = config.phones.find((p) => p.serial === serial);
  if (listed) return listed.ports;
  const taken = config.phones.map((p) => range(p.ports));
  let slot = 50 + (spread(serial) % 100);
  for (let tries = 0; tries < 1000; tries += 1, slot += 1) {
    const [lo, hi] = range(portsFor(slot));
    if (!taken.some(([a, b]) => lo <= b && a <= hi)) break;
  }
  return portsFor(slot);
}

const fileStamp = (path, stat) => {
  try {
    const s = stat(path);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return 'missing';
  }
};

// For a long-running process: config.json is read again only when its time or size changes (one stat per call),
// so edits apply without a restart. `changed` says whether the settings differ from the last call's. A file that
// stops parsing (an editor midway through saving it) keeps the settings read before it, with the error to report,
// and is read again on the next call.
export function watchConfig(env = process.env, { stat = statSync, read = readFileSync } = {}) {
  let last = null;
  let good = null;
  let stamp = null;
  return () => {
    const path = configPath(env);
    const home = homeDir(env);
    const now = fileStamp(path, stat);
    if (last && now === stamp) return { ...last, changed: false };
    let next;
    if (now === 'missing') {
      next = { config: normalizeConfig({}), path, home, exists: false, error: '' };
    } else {
      try {
        next = { config: normalizeConfig(JSON.parse(String(read(path, 'utf8')).replace(/^\uFEFF/, ''))), path, home, exists: true, error: '' };
      } catch (e) {
        next = good
          ? { ...good, error: `config.json inválido (${e.message}); valem as configurações de antes até ele ser corrigido.` }
          : { config: normalizeConfig({}), path, home, exists: true, error: `config.json inválido (${e.message}); usando o padrão.` };
      }
    }
    if (!next.error) good = next;
    stamp = next.error ? null : now;
    const changed = !last || JSON.stringify([next.config, next.error]) !== JSON.stringify([last.config, last.error]);
    last = next;
    return { ...next, changed };
  };
}
