import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { normalizeConfig, portsFor, portsForPhone, watchConfig } from '../lib/config.mjs';

const A = 'R5CT11111111';
const B = 'XM0TEST00001';
const scratch = () => mkdtempSync(join(tmpdir(), 'borges-android-config-'));
const clean = (dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 10 });

test('watchConfig reads config.json again only when its time or size changes', () => {
  let stamp = { mtimeMs: 1, size: 10 };
  let content = JSON.stringify({ phones: [{ serial: A }] });
  let reads = 0;
  const read = watchConfig({ BORGES_ANDROID_HOME: 'C:\\casa' }, { stat: () => stamp, read: () => { reads += 1; return content; } });
  assert.equal(read().config.phones[0].serial, A);
  read();
  read();
  assert.equal(reads, 1, 'one stat per call, no read');
  stamp = { mtimeMs: 2, size: 10 };
  content = JSON.stringify({ phones: [{ serial: B }] });
  const r = read();
  assert.equal(reads, 2);
  assert.equal(r.changed, true);
  assert.equal(r.config.phones[0].serial, B);
  stamp = { mtimeMs: 2, size: 11 };
  assert.equal(read().changed, false, 'read again, the same settings');
  assert.equal(reads, 3);
});

test('watchConfig: a missing file is the defaults; edits apply; the same settings are no change', () => {
  const home = scratch();
  try {
    const path = join(home, 'config.json');
    const read = watchConfig({ BORGES_ANDROID_HOME: home });
    let r = read();
    assert.deepEqual([r.path, r.home, r.exists, r.error, r.changed, r.config.phones.length], [path, home, false, '', true, 0]);
    assert.equal(read().changed, false);

    writeFileSync(path, JSON.stringify({ phones: [{ serial: A, name: 'Galaxy A55' }] }));
    r = read();
    assert.deepEqual([r.exists, r.changed, r.config.phones[0].name], [true, true, 'Galaxy A55']);
    assert.equal(read().changed, false);

    const later = new Date(Date.now() + 60000);
    utimesSync(path, later, later);
    assert.equal(read().changed, false, 'touched, not changed');

    writeFileSync(path, `\uFEFF${JSON.stringify({ phones: [{ serial: B, name: 'Moto de testes' }, { serial: A, name: 'Galaxy A55' }] })}`);
    r = read();
    assert.equal(r.changed, true);
    assert.deepEqual(r.config.phones.map((p) => [p.serial, p.default]), [[B, true], [A, false]], 'a BOM is fine');

    rmSync(path);
    r = read();
    assert.deepEqual([r.exists, r.changed, r.config.phones.length], [false, true, 0]);
  } finally {
    clean(home);
  }
});

test('watchConfig: a file broken midway keeps the settings read before it, and says so', () => {
  const home = scratch();
  try {
    const path = join(home, 'config.json');
    writeFileSync(path, JSON.stringify({ phones: [{ serial: A, name: 'Galaxy A55' }] }));
    const read = watchConfig({ BORGES_ANDROID_HOME: home });
    read();
    writeFileSync(path, '{ "phones": [');
    let r = read();
    assert.match(r.error, /^config\.json inválido \(.+\); valem as configurações de antes até ele ser corrigido\.$/);
    assert.equal(r.config.phones[0].name, 'Galaxy A55');
    assert.equal(r.changed, true);
    assert.equal(read().changed, false);

    writeFileSync(path, JSON.stringify({ phones: [{ serial: B, name: 'Moto de testes' }] }));
    r = read();
    assert.deepEqual([r.error, r.changed, r.config.phones[0].serial], ['', true, B]);

    const fresh = watchConfig({ BORGES_ANDROID_HOME: home, BORGES_ANDROID_CONFIG: join(home, 'outro.json') });
    writeFileSync(join(home, 'outro.json'), 'nada');
    r = fresh();
    assert.equal(r.path, join(home, 'outro.json'));
    assert.match(r.error, /^config\.json inválido \(.+\); usando o padrão\.$/, 'broken from the start: the defaults');
    assert.equal(r.config.phones.length, 0);
  } finally {
    clean(home);
  }
});

test('portsForPhone: a listed phone keeps its range; any other gets its own, the same every time, clear of the listed ones', () => {
  const config = normalizeConfig({ phones: [{ serial: A }, { serial: B }] });
  assert.equal(portsForPhone(config, A), '27183:27192');
  assert.equal(portsForPhone(config, B), '27193:27202');
  const other = portsForPhone(config, 'R5CT22222222');
  assert.equal(other, portsForPhone(normalizeConfig({ phones: [{ serial: B }] }), 'R5CT22222222'), 'every process picks the same range');
  const [lo, hi] = other.split(':').map(Number);
  assert.equal(hi - lo, 9);
  assert.ok(lo >= Number(portsFor(50).split(':')[0]), 'far from the ranges listed phones get');

  const crowded = normalizeConfig({ phones: [{ serial: A, ports: other }] });
  const moved = portsForPhone(crowded, 'R5CT22222222');
  const [mlo, mhi] = moved.split(':').map(Number);
  assert.ok(mhi < lo || mlo > hi, `${moved} overlaps ${other}`);
  assert.match(portsForPhone(normalizeConfig({}), A), /^\d+:\d+$/, 'with no phone configured too');
});
