// Posts waiting in <home>\posts\queue: reading them (Markdown with a front matter, or JSON), checking them
// against config.json, and moving them, with the media files beside them, to done\ or failed\.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { recipeFile } from './recipes.mjs';

export const POST_EXTENSIONS = new Set(['.md', '.json']);
export const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif']);
export const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.3gp']);

// What the bundled guides of these networks need besides text.
export const NETWORK_NEEDS = {
  instagram: { media: true },
  tiktok: { media: true },
  youtube: { video: true, titleMax: 100 },
};

const text = (v) => (v === undefined || v === null ? '' : String(v).trim());
const pad = (n) => String(n).padStart(2, '0');

export const mediaKind = (path) => {
  const ext = extname(path).toLowerCase();
  return IMAGE_EXT.has(ext) ? 'image' : VIDEO_EXT.has(ext) ? 'video' : null;
};

// "2026-12-05 09:00" is local time; a trailing Z or +hh:mm makes it absolute. A date alone is midnight.
const WHEN = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

export function parseWhen(value) {
  const raw = text(value);
  if (!raw) return { date: null, error: '' };
  const m = WHEN.exec(raw);
  const bad = { date: null, error: `when inválido: "${raw}" (use AAAA-MM-DD HH:MM, hora local)` };
  if (!m) return bad;
  const [y, mo, d, h = 0, mi = 0, s = 0] = m.slice(1, 7).map((x) => (x === undefined ? undefined : Number(x)));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return bad;
  let date;
  if (m[7]) {
    const zone = m[7].toUpperCase();
    const offset = zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
    date = new Date(Date.UTC(y, mo - 1, d, h, mi, s) - offset * 60000);
    if (new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return bad;
  } else {
    date = new Date(y, mo - 1, d, h, mi, s);
    if (date.getDate() !== d || date.getMonth() !== mo - 1) return bad;
  }
  return { date, error: '' };
}

export const formatLocal = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;

const normalizeText = (s) => String(s).replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');

function unquote(value) {
  const v = value.trim();
  if (v.length >= 2 && v[0] === '"' && v.at(-1) === '"') return v.slice(1, -1).replace(/\\(["\\])/g, '$1');
  if (v.length >= 2 && v[0] === "'" && v.at(-1) === "'") return v.slice(1, -1).replace(/''/g, "'");
  return v.replace(/\s+#.*$/, '').trim();
}

function inlineList(value) {
  const items = [];
  let cur = '';
  let quote = '';
  for (const ch of value.slice(1, -1)) {
    if (quote) {
      if (ch === quote) quote = '';
      cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ',') {
      items.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  items.push(cur);
  return items.map(unquote).filter(Boolean);
}

// A small YAML subset: key: value, key: [a, b], or key: followed by "- item" lines; # starts a comment.
function parseFrontMatter(lines, problems) {
  const fields = {};
  let listKey = null;
  for (const line of lines) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = /^\s*-\s*(.*)$/.exec(line);
    if (item && listKey) {
      const v = unquote(item[1]);
      if (v) fields[listKey].push(v);
      continue;
    }
    const kv = /^([A-Za-z_][\w-]*)\s*:(.*)$/.exec(line);
    if (!kv) {
      problems.push(`linha que o robô não entende no cabeçalho: "${line.trim()}"`);
      continue;
    }
    const key = kv[1].toLowerCase();
    const value = kv[2].trim();
    listKey = null;
    if (!value || /^#/.test(value)) {
      fields[key] = [];
      listKey = key;
    } else if (/^\[.*\]$/.test(value)) {
      fields[key] = inlineList(value);
    } else {
      fields[key] = unquote(value);
    }
  }
  return fields;
}

const scalar = (v) => (Array.isArray(v) ? (v.length ? String(v[0]) : '') : text(v));
const list = (v) => (Array.isArray(v) ? v.map(text).filter(Boolean) : text(v) ? [text(v)] : []);

// { network, account, when, media[], text, problems[] } from a file's content.
export function parsePostContent(raw, ext) {
  const content = String(raw).replace(/^\uFEFF/, '');
  const problems = [];
  if (ext === '.json') {
    let data;
    try {
      data = JSON.parse(content);
    } catch (e) {
      return { network: '', account: '', when: '', media: [], text: '', problems: [`JSON inválido (${e.message})`] };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { network: '', account: '', when: '', media: [], text: '', problems: ['o JSON precisa ser um objeto'] };
    if (data.text !== undefined && typeof data.text !== 'string') problems.push('"text" precisa ser um texto');
    return {
      network: text(data.network).toLowerCase(),
      account: text(data.account),
      when: text(data.when),
      media: list(data.media),
      text: typeof data.text === 'string' ? normalizeText(data.text) : '',
      problems,
    };
  }
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  if (lines[0].trim() !== '---') {
    return { network: '', account: '', when: '', media: [], text: normalizeText(content), problems: ['o arquivo precisa começar com o cabeçalho entre linhas ---'] };
  }
  const close = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (close < 0) return { network: '', account: '', when: '', media: [], text: '', problems: ['falta a linha --- que fecha o cabeçalho'] };
  const fields = parseFrontMatter(lines.slice(1, close), problems);
  return {
    network: scalar(fields.network).toLowerCase(),
    account: scalar(fields.account),
    when: scalar(fields.when),
    media: list(fields.media),
    text: normalizeText(lines.slice(close + 1).join('\n')),
    problems,
  };
}

// The same text on the same network and account is the same post, whatever the file is called.
export const postKey = (network, account, body) => createHash('sha256').update(`${network}\n${account}\n${body}`).digest('hex').slice(0, 16);

export function readPost(file) {
  const path = resolve(file);
  const ext = extname(path).toLowerCase();
  const st = statSync(path);
  const parsed = parsePostContent(readFileSync(path, 'utf8'), ext);
  const when = parseWhen(parsed.when);
  if (when.error) parsed.problems.push(when.error);
  const media = parsed.media.map((raw) => {
    const abs = isAbsolute(raw) ? resolve(raw) : resolve(dirname(path), raw);
    let exists = false;
    try {
      exists = statSync(abs).isFile();
    } catch {
      exists = false;
    }
    return { raw, path: abs, kind: mediaKind(abs), exists };
  });
  const queuedAt = new Date(st.mtimeMs);
  return {
    file: path,
    name: basename(path),
    ext,
    network: parsed.network,
    account: parsed.account,
    whenRaw: parsed.when,
    when: when.date,
    dueAt: when.date || queuedAt,
    queuedAt,
    media,
    text: parsed.text,
    key: postKey(parsed.network, parsed.account, parsed.text),
    problems: parsed.problems,
  };
}

const describeChars = (chars) => chars.map((c) => (c === '\t' ? 'tab' : c)).join(' ');

// What keeps this post from going out, in Portuguese for the user. Empty when it can go.
export function validatePost(post, config, home) {
  const problems = [...post.problems];
  const nets = config.posting.networks;
  const n = nets[post.network];
  if (!post.network) problems.push('falta a rede (network)');
  else if (!n) problems.push(`rede desconhecida: "${post.network}" (as do config.json: ${Object.keys(nets).join(', ')})`);
  else if (!n.enabled) problems.push(`${n.label} está desligada no config.json (posting.networks.${post.network}.enabled)`);
  else if (!recipeFile(post.network, config, home)) problems.push(`não há guia de postagem para ${n.label}`);
  if (!post.text) problems.push('o post não tem texto');
  for (const m of post.media) {
    if (!m.exists) problems.push(`mídia não encontrada: ${m.raw}`);
    else if (!m.kind) problems.push(`mídia de tipo não aceito: ${m.raw} (só imagem ${[...IMAGE_EXT].join(' ')} ou vídeo ${[...VIDEO_EXT].join(' ')})`);
  }
  if (n) {
    const needs = NETWORK_NEEDS[post.network] || {};
    if (needs.media && !post.media.length) problems.push(`${n.label} precisa de pelo menos uma foto ou vídeo (media)`);
    if (needs.video && (post.media.length !== 1 || post.media[0].kind !== 'video')) problems.push(`${n.label} precisa de um vídeo, e só um (media)`);
    const first = post.text.split('\n')[0];
    if (needs.titleMax && [...first].length > needs.titleMax) problems.push(`a primeira linha vira o título no ${n.label} e passa de ${needs.titleMax} caracteres (${[...first].length})`);
    if (n.asciiCaptionOnly) {
      const odd = [...new Set([...post.text].filter((c) => c !== '\n' && (c < ' ' || c > '~')))];
      if (odd.length) problems.push(`${n.label} só recebe texto ASCII pelo celular; troque ou tire: ${describeChars(odd.slice(0, 8))}${odd.length > 8 ? ' ...' : ''}`);
    }
  }
  return problems;
}

// Every post file at the top of the queue folder, read and checked, oldest due first.
export function listQueue(queueDir, config, home) {
  if (!existsSync(queueDir)) return [];
  const posts = [];
  for (const entry of readdirSync(queueDir, { withFileTypes: true })) {
    if (!entry.isFile() || /^[.~]/.test(entry.name) || !POST_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
    let post;
    try {
      post = readPost(join(queueDir, entry.name));
    } catch (e) {
      continue; // gone or unreadable between the listing and the read: the next round sees it again
    }
    post.invalid = validatePost(post, config, home);
    posts.push(post);
  }
  return posts.sort((a, b) => a.dueAt - b.dueAt || a.name.localeCompare(b.name));
}

const winPath = process.platform === 'win32';
export const samePath = (p) => (winPath ? resolve(p).toLowerCase() : resolve(p));

export function isInside(child, parent) {
  const r = relative(parent, child);
  return Boolean(r) && !r.startsWith('..') && !isAbsolute(r);
}

export const stamp = (date) => `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

// Writes media references that point outside the queue as absolute paths, for a post moved one folder deeper.
function rewriteOutsideRefs(file, post, queueDir) {
  const outside = post.media.filter((m) => !isAbsolute(m.raw) && !isInside(m.path, queueDir));
  if (!outside.length) return;
  let content = readFileSync(file, 'utf8');
  if (post.ext === '.json') {
    const data = JSON.parse(content.replace(/^\uFEFF/, ''));
    const map = new Map(outside.map((m) => [m.raw, m.path]));
    data.media = list(data.media).map((r) => map.get(r) || r);
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    return;
  }
  const lines = content.split('\n');
  const close = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  for (let i = 1; i < close; i += 1) {
    for (const m of outside) {
      if (lines[i].includes(m.raw)) lines[i] = lines[i].replace(m.raw, m.path.includes(' ') || m.path.includes('#') ? `"${m.path}"` : m.path);
    }
  }
  content = lines.join('\n');
  writeFileSync(file, content, 'utf8');
}

// Moves a post and the media files that sit inside the queue to `toDir`, keeping their relative layout so the
// post's references stay valid. A name already taken there sends the whole set into a folder of its own.
// Media another queued post still uses is copied instead of moved. Returns the post's new path.
export function movePost(post, toDir, queueDir, { shared = new Set(), now = new Date() } = {}) {
  const items = [{ from: post.file, rel: relative(queueDir, post.file), copy: false }];
  const seen = new Set([samePath(post.file)]);
  for (const m of post.media) {
    if (!m.exists || !isInside(m.path, queueDir) || seen.has(samePath(m.path))) continue;
    seen.add(samePath(m.path));
    items.push({ from: m.path, rel: relative(queueDir, m.path), copy: shared.has(samePath(m.path)) });
  }
  let base = toDir;
  if (items.some((i) => existsSync(join(toDir, i.rel)))) {
    const stem = basename(post.name, extname(post.name));
    base = join(toDir, `${stem}-${stamp(now)}`);
    for (let n = 2; existsSync(base); n += 1) base = join(toDir, `${stem}-${stamp(now)}-${n}`);
  }
  for (const i of items) {
    const to = join(base, i.rel);
    mkdirSync(dirname(to), { recursive: true });
    if (i.copy) copyFileSync(i.from, to);
    else renameSync(i.from, to);
  }
  const moved = join(base, items[0].rel);
  if (base !== toDir) rewriteOutsideRefs(moved, post, queueDir);
  return moved;
}

// A new post file for the queue: the front matter filled in, the text left for the user to write.
export function postTemplate({ network, account = '', when = '' }) {
  return [
    '---',
    `network: ${network}`,
    account ? `account: ${account}` : '# account: vazio usa a conta da rede no config.json',
    when ? `when: ${when}` : '# when: 2026-12-31 09:00 (hora local; sem when, sai na próxima rodada)',
    '# media:',
    '#   - foto.png',
    '# Escreva o texto do post embaixo da linha --- que fecha este cabeçalho. Sem texto, o robô não posta.',
    '---',
    '',
  ].join('\n');
}
