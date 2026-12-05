import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { normalizeConfig } from '../lib/config.mjs';
import {
  alive, cmdLine, ensureMirror, mirrorEnabled, parsePlace, parseProcesses, parseScreens, pickPlace, placement, readTrayPlace,
  scrcpyArgs, scrcpyTargets, splitCommandLine, trayPlace, visiblePlace, windowShows,
} from '../lib/mirror.mjs';

const A = { serial: 'R5CT11111111', ids: ['R5CT11111111', '192.0.2.9:42155'], titles: ['Galaxy A55', 'SM-A556E'] };
const B = { serial: 'XM0TEST00001', ids: ['192.0.2.12:34985'], titles: ['Moto de testes', 'moto-g84-5G'] };
const EXE = '"C:/Users/Teste/.borges-android/tools/scrcpy/scrcpy.exe"';

test('splits a Windows command line the way scrcpy reads it', () => {
  assert.deepEqual(splitCommandLine(`${EXE} --serial=R5CT11111111 --window-title="Galaxy A55" --no-audio`),
    ['C:/Users/Teste/.borges-android/tools/scrcpy/scrcpy.exe', '--serial=R5CT11111111', '--window-title=Galaxy A55', '--no-audio']);
  assert.deepEqual(splitCommandLine('scrcpy.exe  "--window-title=Moto de testes"\t--no-audio '),
    ['scrcpy.exe', '--window-title=Moto de testes', '--no-audio']);
  assert.deepEqual(splitCommandLine(''), []);
});

test('reads the adb ids and the title a scrcpy command line names', () => {
  assert.deepEqual(scrcpyTargets(`${EXE} --serial=R5CT11111111 --window-title="Galaxy A55" --no-audio`),
    { ids: ['R5CT11111111'], title: 'Galaxy A55' });
  assert.deepEqual(scrcpyTargets('scrcpy -s 192.0.2.9:42155 --window-title "Galaxy A55"'), { ids: ['192.0.2.9:42155'], title: 'Galaxy A55' });
  assert.deepEqual(scrcpyTargets('scrcpy -sR5CT11111111 --tcpip=192.0.2.12:34985'), { ids: ['R5CT11111111', '192.0.2.12:34985'], title: '' });
  assert.deepEqual(scrcpyTargets('scrcpy -S --no-audio'), { ids: [], title: '' }, '-S turns the screen off; it names no phone');
});

test('a window shows a phone when it names one of its adb ids, or only its title', () => {
  const usb = `${EXE} --serial=R5CT11111111 --window-title="Galaxy A55" --no-audio`;
  assert.ok(windowShows(usb, A));
  assert.ok(!windowShows(usb, B));
  assert.ok(windowShows(`${EXE} --serial=192.0.2.9:42155 --no-audio`, A), 'the same phone over Wi-Fi: no second window');
  assert.ok(windowShows(`${EXE} --window-title="Moto de testes"`, B), 'a window the user opened with only a title');
  assert.ok(!windowShows(`${EXE} --serial=192.0.2.12:34985 --window-title="Galaxy A55"`, A), 'the ids decide over the title');
  assert.ok(!windowShows(`${EXE} --no-audio`, A));
});

test('keeps where a window sat, to reopen it there', () => {
  assert.deepEqual(placement(`${EXE} --serial=192.0.2.9:42155 --port=27183:27192 --window-title="Galaxy A55" --no-audio --window-x=2929 --window-y=50 --window-width=439 --window-height=942`),
    ['--window-x=2929', '--window-y=50', '--window-width=439', '--window-height=942']);
  assert.deepEqual(placement('scrcpy --window-x 10 --always-on-top --record=a.mp4'), ['--window-x=10', '--always-on-top']);
  assert.deepEqual(placement(''), []);
});

test('reads the process list PowerShell prints', () => {
  assert.deepEqual(parseProcesses('{"ProcessId":31592,"CommandLine":"scrcpy.exe --serial=R5CT11111111"}'),
    [{ pid: 31592, cmd: 'scrcpy.exe --serial=R5CT11111111' }]);
  assert.equal(parseProcesses('[{"ProcessId":1,"CommandLine":"a"},{"ProcessId":2,"CommandLine":null}]').length, 2);
  assert.deepEqual(parseProcesses(''), []);
  assert.deepEqual(parseProcesses('not json'), []);
  assert.deepEqual(parseProcesses('{"CommandLine":"x"}'), []);
});

test('alive tells a running process from one that ended', () => {
  assert.ok(alive(process.pid));
  assert.ok(!alive(0));
  const ended = spawnSync(process.execPath, ['-e', '']);
  assert.ok(!alive(ended.pid));
});

test('the line cmd.exe runs quotes every word and drops what cmd would expand', () => {
  assert.equal(cmdLine('C:/Ferramentas/scrcpy/scrcpy.exe', ['--serial=192.0.2.12:34985', '--window-title=Moto "G84" 100%', '--window-x=2480'], 'C:/T/x.log'),
    '""C:/Ferramentas/scrcpy/scrcpy.exe" "--serial=192.0.2.12:34985" "--window-title=Moto G84 100" "--window-x=2480" > "C:/T/x.log" 2>&1"');
  const started = '"C:/Ferramentas/scrcpy/scrcpy.exe" "--serial=192.0.2.12:34985" "--window-title=Moto de testes" "--no-audio" "--window-x=2480"';
  assert.ok(windowShows(started, B), 'a window this server started is found again');
  assert.deepEqual(placement(started), ['--window-x=2480']);
});

test('the flags a phone\'s window starts with: its connection, its own port range and its name', () => {
  assert.deepEqual(scrcpyArgs({ id: '192.0.2.12:34985', ports: '27193:27202', title: 'Moto de testes' }, ['--window-x=10']),
    ['--serial=192.0.2.12:34985', '--port=27193:27202', '--window-title=Moto de testes', '--no-audio', '--window-x=10']);
});

test('a window the user moved reopens where it is now, not where it opened', () => {
  const opened = `${EXE} --serial=192.0.2.12:34985 --port=27193:27202 --window-title="Moto de testes" --no-audio --window-x=3392 --window-y=50 --window-width=424 --window-height=942 --always-on-top`;
  assert.deepEqual(placement(opened, { x: -1084, y: 74, w: 421, h: 942 }),
    ['--window-x=-1084', '--window-y=74', '--window-width=421', '--window-height=942', '--always-on-top']);
  assert.deepEqual(placement('scrcpy --window-x 10 --window-borderless', { x: 5, y: 6, w: 300, h: 600 }),
    ['--window-x=5', '--window-y=6', '--window-width=300', '--window-height=600', '--window-borderless'], 'a spaced flag takes its value along');
});

test('reads the window place PowerShell prints', () => {
  assert.deepEqual(parsePlace('-1565,75,439,941\r\n'), { x: -1565, y: 75, w: 439, h: 941 });
  assert.equal(parsePlace(''), null, 'minimized or hidden: no place');
  assert.equal(parsePlace('Add-Type : erro'), null);
});

test('a recording with no window is not the phone\'s window', () => {
  const rec = `${EXE} --serial=192.0.2.9:42155 --no-window --no-audio --no-control --max-size=1280 --port=27200:27209 --record=C:/T/demo.mp4 --time-limit=55`;
  assert.ok(!windowShows(rec, A));
  assert.ok(!windowShows('scrcpy -s R5CT11111111 -N --record=a.mp4', A));
  assert.ok(!windowShows('scrcpy --serial=R5CT11111111 --no-video-playback', A));
  assert.ok(!windowShows(`${EXE} --window-title="Galaxy A55" --no-window --record=a.mp4`, A), 'by title too');
  assert.ok(windowShows(`${EXE} --serial=R5CT11111111 --no-audio --record=a.mp4`, A), 'a window that also records still shows the phone');
});

test('reads where the tray icon last saw a window', () => {
  const file = { placements: { XM0TEST00001: { Y: 74, W: 421, At: 1700000000000, H: 942, X: -1084 } }, shortcutMade: true };
  assert.deepEqual(trayPlace(file, 'XM0TEST00001'), { rect: { x: -1084, y: 74, w: 421, h: 942 }, at: 1700000000000 });
  assert.equal(trayPlace(file, 'R5CT11111111'), null);
  assert.equal(trayPlace({ placements: { A: { X: '1', Y: 2, W: 300, H: 600, At: 1 } } }, 'A'), null, 'numbers only');
  assert.equal(trayPlace({ placements: { A: { X: -32000, Y: -32000, W: 0, H: 0, At: 1 } } }, 'A'), null, 'a minimized window');
  assert.equal(trayPlace(null, 'A'), null);
});

test('the tray icon\'s file lives in <home>\\state\\tray.json', () => {
  const home = mkdtempSync(join(tmpdir(), 'borges-android-casa-'));
  try {
    const env = { BORGES_ANDROID_HOME: home };
    assert.equal(readTrayPlace(B.serial, env), null, 'no tray icon');
    mkdirSync(join(home, 'state'));
    const saved = { placements: { [B.serial]: { X: -1084, Y: 74, W: 421, H: 942, At: 1700000000000 } } };
    writeFileSync(join(home, 'state', 'tray.json'), `\uFEFF${JSON.stringify(saved)}`);
    assert.deepEqual(readTrayPlace(B.serial, env), { rect: { x: -1084, y: 74, w: 421, h: 942 }, at: 1700000000000 }, 'PowerShell may write a BOM');
    assert.equal(readTrayPlace(A.serial, env), null);
    writeFileSync(join(home, 'state', 'tray.json'), '{"placements": {');
    assert.equal(readTrayPlace(B.serial, env), null, 'half written');
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('reopens at the newer of the tray\'s place and seen', () => {
  const known = { place: ['--window-x=3392', '--window-y=50'], seen: ['--window-x=-1084', '--window-y=74', '--window-width=421', '--window-height=942', '--always-on-top'], seenAt: 2000 };
  const tray = (at) => ({ rect: { x: -1500, y: 300, w: 421, h: 942 }, at });
  assert.deepEqual(pickPlace(known, tray(3000)), ['--window-x=-1500', '--window-y=300', '--window-width=421', '--window-height=942', '--always-on-top'], 'moved while no agent ran');
  assert.deepEqual(pickPlace(known, tray(1000)), known.seen, 'the tray was closed when it moved');
  assert.deepEqual(pickPlace(known, null), known.seen);
  assert.deepEqual(pickPlace({ place: known.place }, null), known.place);
  assert.deepEqual(pickPlace(undefined, tray(1)), ['--window-x=-1500', '--window-y=300', '--window-width=421', '--window-height=942']);
  assert.deepEqual(pickPlace(undefined, null), []);
});

test('reads the screens', () => {
  assert.deepEqual(parseScreens('0,0,1920,1080\r\n1920,0,1920,1080\r\n-1920,0,1920,1080'),
    [{ x: 0, y: 0, w: 1920, h: 1080 }, { x: 1920, y: 0, w: 1920, h: 1080 }, { x: -1920, y: 0, w: 1920, h: 1080 }]);
  assert.deepEqual(parseScreens(''), []);
});

test('a saved place on a screen that left opens where scrcpy picks', () => {
  const three = [{ x: 0, y: 0, w: 1920, h: 1080 }, { x: 1920, y: 0, w: 1920, h: 1080 }, { x: -1920, y: 0, w: 1920, h: 1080 }];
  const left = ['--window-x=-1084', '--window-y=74', '--window-width=421', '--window-height=942', '--always-on-top'];
  assert.deepEqual(visiblePlace(left, three), left);
  assert.deepEqual(visiblePlace(left, three.slice(0, 2)), ['--always-on-top'], 'the left screen is gone');
  assert.deepEqual(visiblePlace(left, null), left, 'screens not known');
  assert.deepEqual(visiblePlace(['--always-on-top'], three), ['--always-on-top']);
  assert.deepEqual(visiblePlace(['--window-x=100', '--window-y=5', '--window-width=400'], three), [], 'title bar above the top edge');
  assert.deepEqual(visiblePlace(['--window-x=100', '--window-y=0', '--window-borderless'], three), ['--window-x=100', '--window-y=0', '--window-borderless'], 'no title bar');
  assert.deepEqual(visiblePlace(['--window-x=1890', '--window-y=74'], [three[0]]), [], 'only 30 px of the bar on a screen');
});

test('mirror.enabled in config.json turns the windows off; BORGES_ANDROID_MIRROR wins over it', () => {
  const on = normalizeConfig({});
  const off = normalizeConfig({ mirror: { enabled: false } });
  assert.equal(mirrorEnabled({}, on, 'win32'), true);
  assert.equal(mirrorEnabled({}, null, 'win32'), true);
  assert.equal(mirrorEnabled({}, off, 'win32'), false);
  assert.equal(mirrorEnabled({ BORGES_ANDROID_MIRROR: 'on' }, off, 'win32'), true);
  assert.equal(mirrorEnabled({ BORGES_ANDROID_MIRROR: 'off' }, on, 'win32'), false);
  assert.equal(mirrorEnabled({ BORGES_ANDROID_MIRROR: 'desligado' }, on, 'win32'), false);
  assert.equal(mirrorEnabled({ BORGES_ANDROID_MIRROR: 'talvez' }, off, 'win32'), false, 'a value it does not know leaves config.json in charge');
  assert.equal(mirrorEnabled({}, on, 'linux'), false, 'the windows are a Windows feature');
});

// Neither case lists processes or starts anything.
test('ensureMirror stops early when the windows are off or scrcpy is missing', async () => {
  const phone = { serial: B.serial, id: '192.0.2.12:34985', ids: B.ids, ports: '27193:27202', title: 'Moto de testes', titles: B.titles };
  const windows = process.platform === 'win32';
  assert.deepEqual(await ensureMirror(phone, { enabled: false }), { status: windows ? 'desligado' : 'so-windows', pid: 0 });
  const scrcpy = join(tmpdir(), 'borges-android-sem-scrcpy', 'scrcpy.exe');
  assert.deepEqual(await ensureMirror(phone, { enabled: true, scrcpy }), { status: windows ? 'sem-scrcpy' : 'so-windows', pid: 0 });
  assert.deepEqual(await ensureMirror(phone, { asked: true, scrcpy }), { status: windows ? 'sem-scrcpy' : 'so-windows', pid: 0 });
});
