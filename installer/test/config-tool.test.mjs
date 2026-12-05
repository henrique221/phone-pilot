import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addPhone, deepMerge, getPath, initConfig, parseValue, removePhone, run, setPath, template, unsetPath } from '../config-tool.mjs';

const tempConfig = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ba-config-'));
  return { dir, file: join(dir, 'config.json'), done: () => rmSync(dir, { recursive: true, force: true }) };
};

test('template: every known network, video apps off, scheduler off in rehearse', () => {
  const t = template();
  assert.deepEqual(Object.keys(t.posting.networks), ['linkedin', 'x', 'threads', 'facebook', 'instagram', 'tiktok', 'youtube']);
  assert.equal(t.posting.networks.tiktok.enabled, false);
  assert.equal(t.posting.networks.linkedin.enabled, true);
  assert.equal(t.posting.scheduler.enabled, false);
  assert.equal(t.posting.scheduler.mode, 'rehearse');
});

test('deepMerge: the existing file wins, arrays are replaced, unknown keys stay', () => {
  const out = deepMerge({ a: { b: 1, c: [1, 2] }, d: 1 }, { a: { c: [3] }, e: 'x' });
  assert.deepEqual(out, { a: { b: 1, c: [3] }, d: 1, e: 'x' });
});

test('initConfig keeps what the person changed and sets the tool paths', () => {
  const out = initConfig({ posting: { networks: { x: { enabled: false } } }, extra: true }, { adb: 'C:\\t\\adb.exe' });
  assert.equal(out.posting.networks.x.enabled, false);
  assert.equal(out.posting.networks.linkedin.enabled, true);
  assert.equal(out.adb, 'C:\\t\\adb.exe');
  assert.equal(out.scrcpy, '');
  assert.equal(out.extra, true);
});

test('addPhone: the first phone is the default and gets the first port range', () => {
  const out = addPhone({}, { serial: 'R5CT11111111', name: 'Galaxy', model: 'SM-A556E' });
  assert.deepEqual(out.phones, [{ serial: 'R5CT11111111', name: 'Galaxy', model: 'SM-A556E', ports: '27183:27192', default: true }]);
});

test('addPhone: a second phone is not the default unless asked, and gets a free range', () => {
  let raw = addPhone({}, { serial: 'A1' });
  raw = addPhone(raw, { serial: 'B2', name: 'Testes' });
  assert.equal(raw.phones[1].default, false);
  assert.equal(raw.phones[1].ports, '27193:27202');
  raw = addPhone(raw, { serial: 'B2', makeDefault: true });
  assert.deepEqual(raw.phones.map((p) => p.default), [false, true]);
  assert.equal(raw.phones[1].name, 'Testes');
});

test('addPhone updates in place and keeps fields not given', () => {
  let raw = addPhone({}, { serial: 'A1', name: 'Velho', use: 'posts' });
  raw = addPhone(raw, { serial: 'A1', name: 'Novo' });
  assert.equal(raw.phones.length, 1);
  assert.equal(raw.phones[0].name, 'Novo');
  assert.equal(raw.phones[0].use, 'posts');
});

test('addPhone needs a serial', () => {
  assert.throws(() => addPhone({}, { name: 'x' }), /serial/);
});

test('removePhone hands the default to the next phone', () => {
  let raw = addPhone({}, { serial: 'A1' });
  raw = addPhone(raw, { serial: 'B2' });
  raw = removePhone(raw, 'A1');
  assert.deepEqual(raw.phones.map((p) => [p.serial, p.default]), [['B2', true]]);
});

test('setPath and getPath walk dotted keys', () => {
  const out = setPath({}, 'posting.networks.linkedin.account', 'Minha Página');
  assert.equal(getPath(out, 'posting.networks.linkedin.account'), 'Minha Página');
  assert.equal(getPath(out, 'posting.nada.aqui'), undefined);
});

test('unsetPath removes one key and ignores a missing branch', () => {
  const raw = { posting: { phone: 'Galaxy', networks: { x: { account: 'eu' } } } };
  assert.deepEqual(unsetPath(raw, 'posting.phone'), { posting: { networks: { x: { account: 'eu' } } } });
  assert.deepEqual(unsetPath(raw, 'nada.aqui'), raw);
  assert.equal(raw.posting.phone, 'Galaxy');
});

test('run unset: the default comes back', () => {
  const t = tempConfig();
  try {
    run(['init', t.file]);
    run(['set', t.file, 'posting.networks.x.account', '--string', 'minha conta']);
    run(['unset', t.file, 'posting.networks.x.account']);
    assert.equal(JSON.parse(run(['get', t.file, 'posting.networks.x.account'])), '');
    assert.equal(JSON.parse(run(['get', t.file, 'posting.networks.x.enabled'])), true);
  } finally {
    t.done();
  }
});

test('parseValue: each kind, and a clear error otherwise', () => {
  assert.equal(parseValue({ string: 'x y' }), 'x y');
  assert.equal(parseValue({ bool: 'TRUE' }), true);
  assert.equal(parseValue({ number: '15' }), 15);
  assert.deepEqual(parseValue({ list: 'a, b,,c' }), ['a', 'b', 'c']);
  assert.deepEqual(parseValue({ json: '{"a":1}' }), { a: 1 });
  assert.throws(() => parseValue({ bool: 'sim' }), /true ou false/);
  assert.throws(() => parseValue({}), /--string/);
});

test('run: init, add-phone, set, get and show on a real file', () => {
  const t = tempConfig();
  try {
    run(['init', t.file, '--adb', 'C:\\x\\adb.exe']);
    const added = JSON.parse(run(['add-phone', t.file, '--serial', 'R5CT11111111', '--name', 'Galaxy A54', '--use', 'Uso geral']));
    assert.equal(added.default, true);
    run(['set', t.file, 'posting.networks.linkedin.account', '--string', 'Página "Teste"']);
    run(['set', t.file, 'posting.scheduler.enabled', '--bool', 'true']);
    assert.equal(JSON.parse(run(['get', t.file, 'posting.networks.linkedin.account'])), 'Página "Teste"');
    assert.equal(JSON.parse(run(['get', t.file, 'posting.scheduler.mode'])), 'rehearse');
    const shown = JSON.parse(run(['show', t.file]));
    assert.equal(shown.phones[0].name, 'Galaxy A54');
    const text = readFileSync(t.file, 'utf8');
    assert.ok(!text.startsWith('\uFEFF'));
    assert.match(text, /\n {2}"phones": \[/);
  } finally {
    t.done();
  }
});

test('run: a config.json with a BOM still reads', () => {
  const t = tempConfig();
  try {
    writeFileSync(t.file, '\uFEFF{"phones":[{"serial":"A1","name":"Um"}]}', 'utf8');
    assert.equal(JSON.parse(run(['get', t.file, 'phones'])).length, 1);
  } finally {
    t.done();
  }
});
