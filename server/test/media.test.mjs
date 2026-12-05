import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { normalizeConfig } from '../lib/config.mjs';
import {
  albumDirs, albumName, checkAlbum, clearAlbumCommands, countArg, defaultPullDir, formatDate, formatDuration, formatSize, idsArg,
  indexedQuery, mediaLine, mediaQuery, mediaWhere, parseMediaRows, pcFolder, readMediaRows, transferTimeout, uniqueName, windowsSafe,
} from '../lib/media.mjs';
import { shQuote } from '../lib/text.mjs';

const unquote = (s) => s.slice(1, -1).replace(/'\\''/g, "'");

test('parseMediaRows reads every column, NULL as zero, and a path holding ", "', () => {
  const out = [
    'Row: 0 _id=812, media_type=1, _size=2048, date_added=1700000000, date_modified=1699999990, duration=NULL, _data=/storage/emulated/0/DCIM/Camera/IMG_1.jpg',
    'Row: 1 _id=813, media_type=3, _size=5242880, date_added=1699999000, date_modified=NULL, duration=12500, _data=/storage/emulated/0/Movies/Claude/01-a, b.mp4',
    'Row: 2 _id=9, media_type=1, _size=10, date_added=5, date_modified=5, duration=NULL, _data=/storage/1234-ABCD/DCIM/x.jpg',
  ].join('\r\n');
  assert.deepEqual(parseMediaRows(out), [
    { id: 812, kind: 'image', size: 2048, added: 1700000000, modified: 1699999990, durationMs: 0, path: '/storage/emulated/0/DCIM/Camera/IMG_1.jpg', name: 'IMG_1.jpg', folder: 'DCIM/Camera' },
    { id: 813, kind: 'video', size: 5242880, added: 1699999000, modified: 0, durationMs: 12500, path: '/storage/emulated/0/Movies/Claude/01-a, b.mp4', name: '01-a, b.mp4', folder: 'Movies/Claude' },
    { id: 9, kind: 'image', size: 10, added: 5, modified: 5, durationMs: 0, path: '/storage/1234-ABCD/DCIM/x.jpg', name: 'x.jpg', folder: '/storage/1234-ABCD/DCIM' },
  ]);
});

test('parseMediaRows: no result, and rows cut short or out of order are skipped', () => {
  assert.deepEqual(parseMediaRows('No result found.\n'), []);
  assert.deepEqual(parseMediaRows('Row: 0 _id=1, media_type=1\nRow: x\n'), []);
  assert.deepEqual(parseMediaRows('Row: 0 media_type=1, _id=1, _size=1, date_added=1, date_modified=1, duration=1, _data=/a/b.jpg'), []);
});

const ROW = 'Row: 0 _id=812, media_type=1, _size=2048, date_added=1700000000, date_modified=1699999990, duration=NULL, _data=/storage/emulated/0/DCIM/Camera/IMG_1.jpg';
// What content query prints, with exit code 0, when the phone's MediaStore refuses a query: through mediaQuery's
// `(... | head) 2>&1`, stderr included.
const PROVIDER_ERROR = [
  'Error while accessing provider:media',
  'java.lang.IllegalArgumentException: Invalid token nao_existe',
  '\tat android.database.DatabaseUtils.readExceptionFromParcel(DatabaseUtils.java:172)',
  '\tat com.android.commands.content.Content.main(Content.java:735)',
  '',
].join('\r\n');

test('readMediaRows: an error from the phone\'s MediaStore is an error, never an empty gallery', () => {
  assert.throws(
    () => readMediaRows(PROVIDER_ERROR, 'Galaxy A55'),
    /^Error: A galeria do Galaxy A55 não respondeu \(Error while accessing provider:media · java\.lang\.IllegalArgumentException: Invalid token nao_existe\)\./,
  );
  assert.throws(() => readMediaRows('', 'Galaxy A55'), /^Error: A galeria do Galaxy A55 não respondeu \(saída vazia\)\. .*dono do celular\.$/);
  assert.throws(() => readMediaRows(`${ROW}\r\n${PROVIDER_ERROR}`, 'Galaxy A55'), /\(Error while accessing provider:media · .*Invalid token/);
});

test('readMediaRows: "No result found." is none, and rows are rows', () => {
  assert.deepEqual(readMediaRows('No result found.\r\n', 'Galaxy A55'), []);
  assert.deepEqual(readMediaRows(`${ROW}\r\n`, 'Galaxy A55').map((i) => i.id), [812]);
});

test('mediaWhere: kind, ids, folder and name, with LIKE wildcards and quotes taken literally', () => {
  assert.equal(mediaWhere({}), 'media_type IN (1,3)');
  assert.equal(mediaWhere({ kind: 'video' }), 'media_type=3');
  assert.equal(mediaWhere({ kind: 'image', ids: [5, 7] }), 'media_type=1 AND _id IN (5,7)');
  assert.equal(mediaWhere({ folder: '/DCIM/Camera/' }), "media_type IN (1,3) AND _data LIKE '%DCIM/Camera%/%' ESCAPE '\\'");
  assert.equal(mediaWhere({ name: "50%_off's" }), "media_type IN (1,3) AND _display_name LIKE '%50\\%\\_off''s%' ESCAPE '\\'");
  assert.throws(() => mediaWhere({ kind: 'audio' }), /kind/);
});

// The phone's MediaStore is SQLite too: same LIKE, same ESCAPE, ASCII case ignored.
test('mediaWhere on SQLite: folder takes a piece of the folder, in any case, and never the file name', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE files (_id INTEGER, media_type INTEGER, _data TEXT, _display_name TEXT)');
  const insert = db.prepare('INSERT INTO files VALUES (?, 1, ?, ?)');
  [
    '/storage/emulated/0/DCIM/Camera/IMG_1.jpg',
    '/storage/emulated/0/DCIM/Screenshots/Screenshot_1.png',
    '/storage/emulated/0/Pictures/Claude/01-a.jpg',
    '/storage/emulated/0/Download/Cam.jpg',
    '/storage/emulated/0/Pictures/a_b/x.jpg',
    '/storage/emulated/0/Pictures/axb/y.jpg',
  ].forEach((path, i) => insert.run(i + 1, path, path.slice(path.lastIndexOf('/') + 1)));
  const ids = (filters) => db.prepare(`SELECT _id FROM files WHERE ${mediaWhere(filters)} ORDER BY _id`).all().map((r) => r._id);
  assert.deepEqual(ids({ folder: 'Cam' }), [1]);
  assert.deepEqual(ids({ folder: 'screenshot' }), [2]);
  assert.deepEqual(ids({ folder: '/claude/' }), [3]);
  assert.deepEqual(ids({ folder: 'DCIM/Cam' }), [1]);
  assert.deepEqual(ids({ folder: 'a_b' }), [5]);
  assert.deepEqual(ids({ name: 'cam' }), [4]);
});

test('mediaQuery: the newest first, rows cut to the limit, an error kept whole on stdout', () => {
  assert.equal(
    mediaQuery({ kind: 'image' }, 5),
    "(content query --uri content://media/external/file --projection _id:media_type:_size:date_added:date_modified:duration:_data --where 'media_type=1' --sort 'date_added DESC, _id DESC' | head -n 5) 2>&1",
  );
});

test('the album comes from config.json, and a name that would reach other folders is refused', () => {
  assert.equal(checkAlbum(normalizeConfig({}).media.album), 'Claude');
  assert.equal(checkAlbum(normalizeConfig({ media: { album: ' Posts ' } }).media.album), 'Posts');
  assert.equal(normalizeConfig({ media: { album: 'a/b:c' } }).media.album, 'abc', 'config.json drops what Windows refuses');
  for (const bad of ['', '.', '..', '...', 'a\\b', 'a/b', 'a\u0001b']) {
    assert.throws(() => checkAlbum(bad), /^Error: media\.album do config\.json não serve como nome de álbum/, JSON.stringify(bad));
  }
  assert.throws(() => checkAlbum(normalizeConfig({ media: { album: '..' } }).media.album), /media\.album/);
  assert.deepEqual(albumDirs('Posts'), ['/sdcard/Pictures/Posts', '/sdcard/Movies/Posts']);
});

test('clearAlbumCommands: the plain album keeps the plain commands', () => {
  assert.deepEqual(clearAlbumCommands('Claude'), [
    `content delete --uri content://media/external/file --where ${shQuote("_data LIKE '/storage/emulated/0/Pictures/Claude/%' OR _data LIKE '/storage/emulated/0/Movies/Claude/%'")}`,
    "rm -rf '/sdcard/Pictures/Claude' '/sdcard/Movies/Claude'",
  ]);
  assert.equal(clearAlbumCommands("Fotos d'Ana")[1], "rm -rf '/sdcard/Pictures/Fotos d'\\''Ana' '/sdcard/Movies/Fotos d'\\''Ana'");
});

test('clearAlbumCommands on SQLite: only that album, its % and _ taken literally', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE files (_id INTEGER, _data TEXT)');
  const insert = db.prepare('INSERT INTO files VALUES (?, ?)');
  [
    '/storage/emulated/0/Pictures/a_b/01-x.jpg',
    '/storage/emulated/0/Movies/a_b/02-y.mp4',
    '/storage/emulated/0/Pictures/axb/z.jpg',
    '/storage/emulated/0/Pictures/a_b2/w.jpg',
    '/storage/emulated/0/DCIM/a_b/v.jpg',
    "/storage/emulated/0/Pictures/Fotos d'Ana/01.jpg",
    '/storage/emulated/0/Pictures/Claude/01.jpg',
    '/storage/emulated/0/Pictures/Claude2/01.jpg',
  ].forEach((path, i) => insert.run(i + 1, path));
  const cleared = (album) => {
    const where = unquote(clearAlbumCommands(album)[0].split(' --where ')[1]);
    return db.prepare(`SELECT _id FROM files WHERE ${where} ORDER BY _id`).all().map((r) => r._id);
  };
  assert.deepEqual(cleared('a_b'), [1, 2]);
  assert.deepEqual(cleared("Fotos d'Ana"), [6]);
  assert.deepEqual(cleared('Claude'), [7]);
});

test('indexedQuery asks MediaStore for one file by its full path', () => {
  assert.equal(
    indexedQuery('/sdcard/Pictures/Claude/01-a.jpg'),
    `content query --uri content://media/external/file --projection _id --where ${shQuote("_data='/storage/emulated/0/Pictures/Claude/01-a.jpg'")}`,
  );
  assert.ok(indexedQuery("/sdcard/Pictures/Fotos d'Ana/01.jpg").includes(shQuote("_data='/storage/emulated/0/Pictures/Fotos d''Ana/01.jpg'")));
});

test('countArg and idsArg check what the agent passes', () => {
  assert.equal(countArg(undefined, 20, 500), 20);
  assert.equal(countArg('3', 20, 500), 3);
  assert.throws(() => countArg(0, 20, 500), /count/);
  assert.throws(() => countArg(501, 20, 500), /500/);
  assert.throws(() => countArg(2.5, 20, 500), /count/);
  assert.deepEqual(idsArg(undefined), null);
  assert.throws(() => idsArg([]), /ids/); // an empty pick never falls back to the newest
  assert.deepEqual(idsArg([12, '13']), [12, 13]);
  assert.deepEqual(idsArg(12), [12]);
  assert.throws(() => idsArg(['1; rm -rf /']), /id/);
  assert.throws(() => idsArg([-1]), /id/);
});

test('uniqueName adds (2), (3) ignoring case; windowsSafe cleans names Windows refuses', () => {
  assert.equal(uniqueName('a.jpg', []), 'a.jpg');
  assert.equal(uniqueName('a.jpg', ['A.JPG', 'a (2).jpg']), 'a (3).jpg');
  assert.equal(uniqueName('README', ['readme']), 'README (2)');
  assert.equal(windowsSafe('a:b*c?.jpg'), 'a_b_c_.jpg');
  assert.equal(windowsSafe('con.jpg'), '_con.jpg');
  assert.equal(windowsSafe('fim. '), 'fim');
  assert.equal(windowsSafe(''), '_');
});

test('pcFolder takes a drive path or a network share, never a path rooted without a drive', () => {
  assert.equal(pcFolder('C:\\Users\\Teste\\Desktop'), 'C:\\Users\\Teste\\Desktop');
  assert.equal(pcFolder('e:/fotos'), 'e:/fotos');
  assert.equal(pcFolder('\\\\wsl.localhost\\ubuntu\\tmp\\x'), '\\\\wsl.localhost\\ubuntu\\tmp\\x');
  for (const bad of ['/c/Users/Teste/Desktop', '\\Users\\Teste', 'C:fotos', 'fotos', '', '\\\\servidor']) {
    assert.throws(() => pcFolder(bad), /^Error: to /, bad);
  }
});

test('transferTimeout: room for 0.5 MB/s over Wi-Fi and 5 MB/s by cable, never under 30 s', () => {
  assert.equal(transferTimeout('wifi', 100e6), 200000);
  assert.equal(transferTimeout('usb', 400e6), 80000);
  assert.equal(transferTimeout('usb', 100e6), 30000);
  assert.equal(transferTimeout('wifi', 0), 30000);
});

test('albumName: a file from the PC keeps the digits its name starts with', () => {
  assert.equal(albumName(1, '04-12-2025 x.jpg', undefined, 'Claude'), '01-04-12-2025_x.jpg');
  assert.equal(albumName(12, 'IMG 1.png', undefined, 'Claude'), '12-IMG_1.png');
});

test('albumName: copy_media drops only the place a file had in the other phone\'s album', () => {
  assert.equal(albumName(1, '03-foto.jpg', 'Pictures/Claude', 'Claude'), '01-foto.jpg');
  assert.equal(albumName(2, '01-04-12-2025_x.jpg', 'Pictures/Claude', 'Claude'), '02-04-12-2025_x.jpg');
  assert.equal(albumName(1, '100-x.mp4', 'Movies/Claude', 'Claude'), '01-x.mp4');
  assert.equal(albumName(1, '01-a.jpg', 'Download', 'Claude'), '01-01-a.jpg');
  assert.equal(albumName(1, '01-a.jpg', 'DCIM/Claude', 'Claude'), '01-01-a.jpg');
  assert.equal(albumName(1, '03-foto.jpg', 'Pictures/Posts', 'Posts'), '01-foto.jpg', 'the album config.json names');
  assert.equal(albumName(1, '03-foto.jpg', 'Pictures/Claude', 'Posts'), '01-03-foto.jpg');
});

test('defaultPullDir: <media.pullFolder>\\<phone>, or Downloads\\Celulares\\<phone> in the user folder', () => {
  const home = 'C:\\Users\\Teste';
  assert.equal(defaultPullDir('Galaxy A55', { home }), 'C:\\Users\\Teste\\Downloads\\Celulares\\Galaxy A55');
  assert.equal(defaultPullDir('SM_A556E:x', { home }), 'C:\\Users\\Teste\\Downloads\\Celulares\\SM_A556E_x');
  assert.equal(defaultPullDir('Galaxy A55', { pullFolder: 'E:\\Fotos\\Celulares', home }), 'E:\\Fotos\\Celulares\\Galaxy A55');
  assert.equal(defaultPullDir('Galaxy A55', { pullFolder: '\\\\nas\\fotos', home }), '\\\\nas\\fotos\\Galaxy A55');
  for (const bad of ['/c/fotos', 'fotos', '\\fotos']) {
    assert.throws(() => defaultPullDir('Galaxy A55', { pullFolder: bad, home }), /^Error: media\.pullFolder do config\.json precisa ser uma pasta do Windows/, bad);
  }
});

test('sizes, dates and durations in Brazilian Portuguese', () => {
  assert.equal(formatSize(0), '?');
  assert.equal(formatSize(900), '1 KB');
  assert.equal(formatSize(2048), '2 KB');
  assert.equal(formatSize(2202009), '2,1 MB');
  assert.equal(formatSize(5242880), '5 MB');
  assert.equal(formatSize(1342177280), '1,25 GB');
  assert.equal(formatDate(1700000000, 'America/Sao_Paulo'), '14/11/2023 19:13');
  assert.equal(formatDate(0, 'America/Sao_Paulo'), '?');
  assert.equal(formatDuration(0), '');
  assert.equal(formatDuration(12500), '0:13');
  assert.equal(formatDuration(3725000), '1:02:05');
});

test('mediaLine: one line per photo or video, without opening it', () => {
  const [photo, video] = parseMediaRows([
    'Row: 0 _id=812, media_type=1, _size=2048, date_added=1700000000, date_modified=1699999990, duration=NULL, _data=/storage/emulated/0/DCIM/Camera/IMG_1.jpg',
    'Row: 1 _id=813, media_type=3, _size=5242880, date_added=1700000000, date_modified=NULL, duration=12500, _data=/storage/emulated/0/Movies/Claude/01-a, b.mp4',
  ].join('\n'));
  assert.equal(mediaLine(photo, 'America/Sao_Paulo'), 'id 812 · foto · IMG_1.jpg · 2 KB · 14/11/2023 19:13 · DCIM/Camera');
  assert.equal(mediaLine(video, 'America/Sao_Paulo'), 'id 813 · vídeo 0:13 · 01-a, b.mp4 · 5 MB · 14/11/2023 19:13 · Movies/Claude');
});
