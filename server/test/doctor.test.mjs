import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeConfig } from '../lib/config.mjs';
import { doctorReport, nodeInfo, parseVersion } from '../lib/doctor.mjs';

const A = 'R5CT11111111';
const LOADED = {
  config: normalizeConfig({ phones: [{ serial: A, name: 'Galaxy A55' }] }),
  path: 'C:\\Users\\Teste\\.phone-pilot\\config.json',
  home: 'C:\\Users\\Teste\\.phone-pilot',
  exists: true,
  error: '',
};
const ENV = { PHONE_PILOT_ADB: 'C:\\t\\adb.exe', PHONE_PILOT_SCRCPY: 'C:\\t\\scrcpy.exe', PHONE_PILOT_FFMPEG: 'C:\\t\\ffmpeg.exe' };
const PRINTS = {
  'C:\\t\\adb.exe': 'Android Debug Bridge version 1.0.41\nVersion 36.0.0-13206524\nInstalled as C:\\t\\adb.exe\n',
  'C:\\t\\scrcpy.exe': 'scrcpy 3.3.1 <https://github.com/Genymobile/scrcpy>\n\nDependencies (compiled / linked):\n',
  'C:\\t\\ffmpeg.exe': 'ffmpeg version 7.1-full_build Copyright (c) 2000-2024 the FFmpeg developers\n',
};
const ROWS = [{ serial: A, state: 'device', id: A }, { serial: 'ZZ9', state: 'ausente', id: null }];

test('parseVersion reads what each program prints', () => {
  assert.equal(parseVersion('adb', PRINTS['C:\\t\\adb.exe']), '36.0.0-13206524', 'the release, which tells two copies apart');
  assert.equal(parseVersion('adb', 'Android Debug Bridge version 1.0.39\n'), '1.0.39');
  assert.equal(parseVersion('scrcpy', PRINTS['C:\\t\\scrcpy.exe']), '3.3.1');
  assert.equal(parseVersion('ffmpeg', PRINTS['C:\\t\\ffmpeg.exe']), '7.1-full_build');
  assert.equal(parseVersion('scrcpy', ''), '');
  assert.equal(parseVersion('adb', undefined), '');
});

test('nodeInfo: Node 22 or newer', () => {
  assert.deepEqual(nodeInfo('22.0.0'), { version: '22.0.0', ok: true });
  assert.deepEqual(nodeInfo('26.1.0'), { version: '26.1.0', ok: true });
  assert.deepEqual(nodeInfo('20.11.1'), { version: '20.11.1', ok: false });
});

test('doctorReport: each program found and its version, the config and the phones', async () => {
  const ran = [];
  const run = async (exe, args) => {
    ran.push([exe, ...args]);
    return { code: 0, stdout: PRINTS[exe], stderr: '' };
  };
  const report = await doctorReport({ loaded: LOADED, version: '0.1.0', env: ENV, run, listPhones: async () => ROWS, find: (p) => p });
  assert.deepEqual(Object.keys(report), ['server', 'node', 'home', 'config', 'adb', 'scrcpy', 'ffmpeg', 'phones']);
  assert.deepEqual(report.server, { version: '0.1.0' });
  assert.deepEqual(report.node, nodeInfo());
  assert.equal(report.home, LOADED.home);
  assert.deepEqual(report.config, { path: LOADED.path, exists: true, error: '', phones: 1 });
  assert.deepEqual(report.adb, { path: 'C:\\t\\adb.exe', found: true, version: '36.0.0-13206524', error: '' });
  assert.deepEqual(report.scrcpy, { path: 'C:\\t\\scrcpy.exe', found: true, version: '3.3.1', error: '' });
  assert.deepEqual(report.ffmpeg, { path: 'C:\\t\\ffmpeg.exe', found: true, version: '7.1-full_build', error: '' });
  assert.deepEqual(report.phones, { configured: 1, inAdb: 1, ready: 1, list: ROWS, error: '' });
  assert.deepEqual(ran.map((r) => r.slice(1)), [['version'], ['--version'], ['-version']]);
});

test('doctorReport: a program that is not found is never run, and without adb there are no phones to see', async () => {
  const never = () => { throw new Error('should not run'); };
  const report = await doctorReport({ loaded: { ...LOADED, error: 'config.json inválido (x); usando o padrão.' }, env: ENV, run: never, listPhones: never, find: () => null });
  assert.deepEqual(report.adb, { path: 'C:\\t\\adb.exe', found: false, version: '', error: 'C:\\t\\adb.exe não encontrado' });
  assert.equal(report.scrcpy.found, false);
  assert.equal(report.ffmpeg.found, false);
  assert.deepEqual(report.phones, { configured: 1, inAdb: 0, ready: 0, list: [], error: 'sem adb, não dá para ver os celulares' });
  assert.equal(report.config.error, 'config.json inválido (x); usando o padrão.');
});

test('doctorReport never throws: what fails becomes an error field', async () => {
  const run = async (exe) => {
    if (exe.endsWith('scrcpy.exe')) throw new Error('scrcpy.exe --version passou de 10000 ms sem terminar');
    if (exe.endsWith('ffmpeg.exe')) return { code: 1, stdout: '', stderr: 'quebrado\n' };
    return { code: 0, stdout: PRINTS[exe], stderr: '' };
  };
  const listPhones = async () => { throw new Error('adb devices falhou: protocol fault'); };
  const report = await doctorReport({ loaded: LOADED, env: ENV, run, listPhones, find: (p) => p });
  assert.deepEqual(report.scrcpy, { path: 'C:\\t\\scrcpy.exe', found: true, version: '', error: 'scrcpy.exe --version passou de 10000 ms sem terminar' });
  assert.deepEqual(report.ffmpeg, { path: 'C:\\t\\ffmpeg.exe', found: true, version: '', error: 'saiu com código 1: quebrado' });
  assert.deepEqual(report.phones, { configured: 1, inAdb: 0, ready: 0, list: [], error: 'adb devices falhou: protocol fault' });
});
