// Photos and videos in a phone's MediaStore, read through Android's `content` shell command, and the names they
// get on the PC. Used by list_media, pull_media and copy_media, which move files without touching the screen, and
// by push_media for the gallery album (media.album in config.json).
import { win32 } from 'node:path';
import { shQuote } from './text.mjs';

// In the order the rows print them; _data goes last because a path may hold ", ".
const COLUMNS = ['_id', 'media_type', '_size', 'date_added', 'date_modified', 'duration', '_data'];
const STORAGE = '/storage/emulated/0/';
const KINDS = { image: 'media_type=1', video: 'media_type=3' };
const DRIVE_OR_SHARE = /^([A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/;

// Media goes to the gallery and is picked inside each app: an adb share intent cannot grant an app read access to it.
export const MEDIA_FOLDERS = { image: 'Pictures', video: 'Movies' };

const number = (v) => (/^-?\d+$/.test(v) ? Number(v) : 0);

// "Row: 0 _id=12, media_type=1, ..., _data=/storage/...", or null when the line is not a whole row.
function parseRow(line) {
  if (!line.startsWith('Row: ')) return null;
  let pos = line.indexOf(' ', 5) + 1;
  if (pos === 0) return null;
  const values = [];
  for (let i = 0; i < COLUMNS.length; i += 1) {
    const key = `${COLUMNS[i]}=`;
    if (!line.startsWith(key, pos)) return null;
    pos += key.length;
    const end = i + 1 < COLUMNS.length ? line.indexOf(`, ${COLUMNS[i + 1]}=`, pos) : line.length;
    if (end < 0) return null;
    values.push(line.slice(pos, end));
    pos = end + 2;
  }
  if (!/^\d+$/.test(values[0])) return null;
  const path = values[6];
  const slash = path.lastIndexOf('/');
  const dir = path.slice(0, Math.max(slash, 0));
  return {
    id: Number(values[0]),
    kind: values[1] === '3' ? 'video' : 'image',
    size: number(values[2]),
    added: number(values[3]),
    modified: number(values[4]),
    durationMs: number(values[5]),
    path,
    name: path.slice(slash + 1),
    folder: `${dir}/`.startsWith(STORAGE) ? `${dir}/`.slice(STORAGE.length, -1) : dir,
  };
}

export function parseMediaRows(output) {
  return String(output ?? '').split('\n').map((l) => parseRow(l.replace(/\r$/, ''))).filter(Boolean);
}

// What list_media, pull_media and copy_media read. content query exits 0 either way: it prints "No result found."
// when nothing matches, and "Error while accessing provider:..." with a Java stack trace when the phone's MediaStore
// cannot answer (mediaQuery brings that to stdout). Neither that nor a silent phone may read as an empty gallery.
export function readMediaRows(output, phone) {
  const text = String(output ?? '').replace(/\r/g, '');
  const failed = /^Error while accessing provider/m.test(text);
  const rows = parseMediaRows(text);
  if (!failed && rows.length) return rows;
  if (!failed && /^No result found\.$/m.test(text)) return [];
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('at '));
  const from = Math.max(lines.findIndex((l) => l.startsWith('Error while accessing provider')), 0);
  const why = lines.slice(from, from + 2).join(' · ').slice(0, 300) || 'saída vazia';
  throw new Error(`A galeria do ${phone} não respondeu (${why}). Se ele acabou de ligar, pode faltar o primeiro desbloqueio, que é do dono do celular.`);
}

const sqlText = (s) => `'${String(s).replace(/'/g, "''")}'`;
const likeLiteral = (s) => String(s).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');

// value LIKE pattern, with pattern's own % and _ taken literally. ESCAPE only when the text needs it, so the
// usual album ("Claude") keeps the plain form.
function likeStart(column, prefix) {
  const literal = likeLiteral(prefix);
  return `${column} LIKE ${sqlText(`${literal}%`)}${literal === prefix ? '' : " ESCAPE '\\'"}`;
}

// Only photos and videos; kind, ids, a piece of the folder and a piece of the name narrow it down.
// The folder piece must have a "/" somewhere after it, so it matches the folders and never the file name.
export function mediaWhere({ kind, ids, folder, name } = {}) {
  if (kind && !KINDS[kind]) throw new Error(`kind deve ser image ou video, não ${kind}`);
  const parts = [kind ? KINDS[kind] : 'media_type IN (1,3)'];
  if (ids?.length) parts.push(`_id IN (${idsArg(ids).join(',')})`);
  const dir = String(folder ?? '').replace(/^\/+|\/+$/g, '');
  if (dir) parts.push(`_data LIKE ${sqlText(`%${likeLiteral(dir)}%/%`)} ESCAPE '\\'`);
  if (name) parts.push(`_display_name LIKE ${sqlText(`%${likeLiteral(name)}%`)} ESCAPE '\\'`);
  return parts.join(' AND ');
}

// The newest first (in the order they arrived on the phone), at most limit rows. head cuts only the rows: an error,
// which content query writes to stderr, comes whole on stdout, where readMediaRows sees it.
export function mediaQuery(filters, limit) {
  return `(content query --uri content://media/external/file --projection ${COLUMNS.join(':')} --where ${shQuote(mediaWhere(filters))} `
    + `--sort ${shQuote('date_added DESC, _id DESC')} | head -n ${limit}) 2>&1`;
}

// The album push_media fills and empties with rm -rf: a plain folder name, never "." or "..", which would reach
// the folders around it.
export function checkAlbum(album) {
  const a = String(album ?? '').trim();
  if (!a || /^\.+$/.test(a) || /[\\/\x00-\x1f]/.test(a)) {
    throw new Error(`media.album do config.json não serve como nome de álbum: "${a}". Use um nome simples, como Claude.`);
  }
  return a;
}

export const albumDirs = (album) => Object.values(MEDIA_FOLDERS).map((f) => `/sdcard/${f}/${album}`);

// Empties the album: its MediaStore rows (the files go with them), then its folders and anything not indexed.
export function clearAlbumCommands(album) {
  const where = Object.values(MEDIA_FOLDERS).map((f) => likeStart('_data', `${STORAGE}${f}/${album}/`)).join(' OR ');
  return [
    `content delete --uri content://media/external/file --where ${shQuote(where)}`,
    `rm -rf ${albumDirs(album).map(shQuote).join(' ')}`,
  ];
}

// Whether MediaStore has a row for a file push_media copied, so pickers show it.
export function indexedQuery(remote) {
  const data = String(remote).replace(/^\/sdcard\//, STORAGE);
  return `content query --uri content://media/external/file --projection _id --where ${shQuote(`_data=${sqlText(data)}`)}`;
}

export function countArg(value, def, max) {
  if (value === undefined || value === null || value === '') return def;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`count deve ser um número inteiro de 1 a ${max}`);
  if (n > max) throw new Error(`count: no máximo ${max} por vez`);
  return n;
}

// The ids list_media printed, as numbers; null when none were passed. An empty list is refused: it must never
// turn into "the newest".
export function idsArg(value) {
  if (value === undefined || value === null) return null;
  const list = Array.isArray(value) ? value : [value];
  if (!list.length) throw new Error('ids veio vazio: passe ids de list_media, ou deixe ids de fora para pegar os mais novos (count)');
  return list.map((v) => {
    if (!/^\d+$/.test(String(v).trim())) throw new Error(`id inválido: ${v} (use os ids que list_media mostra)`);
    return Number(String(v).trim());
  });
}

// The name, or "name (2).ext", "name (3).ext"... when taken. Windows ignores case.
export function uniqueName(name, taken) {
  const set = new Set([...taken].map((t) => t.toLowerCase()));
  if (!set.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n += 1) {
    const candidate = `${stem} (${n})${ext}`;
    if (!set.has(candidate.toLowerCase())) return candidate;
  }
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

export function windowsSafe(name) {
  const clean = String(name ?? '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '');
  if (!clean) return '_';
  return RESERVED.test(clean.split('.')[0]) ? `_${clean}` : clean;
}

// The name a file gets in the album: its place in the post (01-, 02-... 100-), then its own name with anything
// but letters, digits and "_.-" turned into "_". from is the folder copy_media found it in on the other phone: a file
// from that phone's album drops the place it had there, so it never carries two. Other names keep their digits.
export function albumName(position, fileName, from, album) {
  const fromAlbum = Object.values(MEDIA_FOLDERS).some((f) => from === `${f}/${album}`);
  const base = fromAlbum ? fileName.replace(/^\d{2,3}-/, '') : fileName;
  return `${String(position).padStart(2, '0')}-${base.replace(/[^\w.-]+/g, '_')}`;
}

// pull_media's folder when the agent names none: <media.pullFolder>\<phone>, or <home>\Downloads\Celulares\<phone>.
export function defaultPullDir(phone, { pullFolder = '', home = '' } = {}) {
  if (!pullFolder) return win32.join(home, 'Downloads', 'Celulares', windowsSafe(phone));
  if (!DRIVE_OR_SHARE.test(pullFolder)) {
    throw new Error(`media.pullFolder do config.json precisa ser uma pasta do Windows com a letra do disco, como C:\\Fotos, ou um compartilhamento \\\\servidor\\pasta: ${pullFolder}`);
  }
  return win32.join(pullFolder, windowsSafe(phone));
}

// pull_media's target: a drive path (C:\...) or a network share (\\server\share\...). A path rooted without a drive,
// like Git Bash's /c/Users/..., would land on whatever drive or share the server runs from.
export function pcFolder(value) {
  const dir = String(value ?? '').trim();
  if (!DRIVE_OR_SHARE.test(dir)) {
    throw new Error(`to precisa ser uma pasta do Windows com a letra do disco, como C:\\Users\\..., ou um compartilhamento \\\\servidor\\pasta: ${dir || '(vazio)'}`);
  }
  return dir;
}

// Room for adb on a slow link: 0.5 MB/s over Wi-Fi, 5 MB/s by cable. A timeout fails the whole transfer.
export const transferTimeout = (transport, size) => Math.max(30000, Math.ceil(size / (transport === 'wifi' ? 5e5 : 5e6)) * 1000);

const decimal = (n, digits) => n.toFixed(digits).replace(/\.?0+$/, '').replace('.', ',');

export function formatSize(bytes) {
  if (!(bytes > 0)) return '?';
  if (bytes < 1048576) return `${Math.max(1, Math.floor(bytes / 1024))} KB`;
  if (bytes < 1073741824) return `${decimal(bytes / 1048576, 1)} MB`;
  return `${decimal(bytes / 1073741824, 2)} GB`;
}

export function formatDate(epochSeconds, timeZone) {
  if (!(epochSeconds > 0)) return '?';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', {
    timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(epochSeconds * 1000)).map((p) => [p.type, p.value]));
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

// A video's length the way players show it: m:ss, or h:mm:ss from one hour on; empty for none.
export function formatDuration(ms) {
  if (!(ms > 0)) return '';
  const s = Math.max(1, Math.floor((ms + 500) / 1000));
  const ss = String(s % 60).padStart(2, '0');
  if (s < 3600) return `${Math.floor(s / 60)}:${ss}`;
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${ss}`;
}

export function mediaLine(item, timeZone) {
  const kind = item.kind === 'video' ? `vídeo ${formatDuration(item.durationMs)}`.trim() : 'foto';
  return [`id ${item.id}`, kind, item.name, formatSize(item.size), formatDate(item.added, timeZone), item.folder].join(' · ');
}
