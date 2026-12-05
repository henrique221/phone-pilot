import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultSerial, normalizeConfig, phonesTable } from '../lib/config.mjs';
import {
  NO_DETAILS, addressOf, detailsCommand, groupPhones, linkLabel, parseDetails, parseDevices, parseMdns, phoneLabel, phoneMatches,
  phoneSummary, pickPhone, serialFromId, transportOf, wantedSerial,
} from '../lib/devices.mjs';

const A = 'R5CT11111111';
const B = 'XM0TEST00001';
const C = 'R5CT22222222';
const MDNS_A = `adb-${A}-AeAdST._adb-tls-connect._tcp`;

const OUT = `* daemon not running; starting now at tcp:5037
* daemon started successfully
List of devices attached
${A}            device product:a55xxx model:SM_A556E device:a55x transport_id:2
${MDNS_A} device product:a55xxx model:SM_A556E device:a55x transport_id:4
192.0.2.12:34985    device product:bangkk_g model:moto_g84_5G device:bangkk transport_id:6
${B}       unauthorized transport_id:5

`;

const CONFIG = normalizeConfig({ phones: [{ serial: A, name: 'Galaxy A55' }, { serial: B, name: 'Moto de testes' }] });
const OPTS = { phones: phonesTable(CONFIG), fallback: defaultSerial(CONFIG) };
const NONE = { phones: phonesTable(normalizeConfig({})), fallback: defaultSerial(normalizeConfig({})) };

// The server asks a phone behind ip:port for its serial; here the answer is given.
function phonesFrom(out, serials = { '192.0.2.12:34985': B }) {
  return groupPhones(parseDevices(out).map((e) => ({ ...e, serial: e.serial || serials[e.id] || null })));
}

const pick = (list, want) => pickPhone(list, { ...OPTS, want });

test('reads each adb line with its transport and, when the id carries it, the phone serial', () => {
  const entries = parseDevices(OUT);
  assert.equal(entries.length, 4);
  assert.deepEqual(entries[0], {
    id: A, state: 'device', transport: 'usb', serial: A, model: 'SM_A556E', product: 'a55xxx', name: 'a55x', transportId: '2',
  });
  assert.equal(entries[1].transport, 'wifi');
  assert.equal(entries[1].serial, A);
  assert.equal(entries[2].transport, 'wifi');
  assert.equal(entries[2].serial, null);
  assert.equal(entries[3].state, 'unauthorized');
  assert.equal(entries[3].model, '');
  assert.equal(transportOf('emulator-5554'), 'emulator');
  assert.equal(serialFromId(`${MDNS_A}.`), A);
  assert.equal(parseDevices('List of devices attached\n\n').length, 0);
});

test('one phone per serial: USB first while it works, Wi-Fi otherwise', () => {
  const phones = phonesFrom(OUT);
  assert.equal(phones.length, 2);
  const [a, b] = phones;
  assert.equal(a.serial, A);
  assert.deepEqual(a.links.map((l) => l.transport), ['usb', 'wifi']);
  assert.equal(a.link.id, A);
  assert.equal(b.serial, B);
  assert.equal(b.state, 'device');
  assert.equal(b.link.id, '192.0.2.12:34985', 'an unauthorized cable loses to a working Wi-Fi link');
  assert.equal(b.model, 'moto_g84_5G');

  const unplugged = phonesFrom(OUT.replace(`${A}            device`, `${A}            offline`));
  assert.equal(unplugged[0].link.id, MDNS_A);
  assert.equal(unplugged[0].state, 'device');
});

test('the default phone from config.json, and another only when asked for', () => {
  const phones = phonesFrom(OUT);
  assert.deepEqual([OPTS.fallback, Object.keys(OPTS.phones)], [A, [A, B]], 'the first phone listed is the default');
  assert.equal(pickPhone(phones, OPTS).serial, A);
  assert.equal(pick(phones, 'Moto').serial, B);
  assert.equal(pick(phones, 'galaxy a55').serial, A);
  assert.equal(pick(phones, 'SM-A556E').serial, A);
  assert.equal(pick(phones, '192.0.2.12:34985').serial, B);
  assert.equal(pick(phones, B).link.transport, 'wifi');
  assert.equal(pick(phones, MDNS_A).link.id, MDNS_A, 'an exact adb id picks that connection');
  assert.equal(pick(phones, A).link.id, A);
  assert.throws(() => pick(phones, '5'), /^Error: \[varios-celulares\] "5" serve para mais de um/, '5 is in both models');
  assert.throws(() => pick(phones, 'pixel'), /^Error: \[sem-celular\] Nenhum celular "pixel" no adb\. Conectados: Galaxy A55 SM-A556E \(R5CT11111111\) \[device\]/);
  assert.throws(() => pick(phones, 'Pixel 9'), /^Error: \[sem-celular\] Nenhum celular "Pixel 9" no adb/);
});

test('the configured default missing from adb: no other phone stands in for it', () => {
  const onlyB = phonesFrom(OUT).filter((p) => p.serial === B);
  assert.throws(() => pickPhone(onlyB, OPTS), (e) => e.message.startsWith('[sem-celular] O celular padrão, Galaxy A55 (R5CT11111111), não está no adb')
    && e.message.includes('Outro celular só com device="<nome ou serial>", e só quando o usuário pedir.')
    && e.message.includes('Moto de testes moto-g84-5G (XM0TEST00001) [device]')
    && e.message.endsWith('Avise o usuário em vez de tentar outra ferramenta.'));
  assert.throws(() => pickPhone([], OPTS), (e) => e.message.startsWith('[sem-celular] O celular padrão, Galaxy A55 (R5CT11111111)')
    && !e.message.includes('Outro celular'));
  assert.equal(pick(onlyB, 'Moto').serial, B, 'asked for by name, the other phone works');
});

test('a phone that is not ready says why', () => {
  const cable = phonesFrom(`List of devices attached\n${B} unauthorized transport_id:5\n`);
  assert.throws(() => pick(cable, 'Moto'), /^Error: \[nao-autorizado\] Moto de testes \(XM0TEST00001\) pede autorização: o dono do celular precisa tocar em "Permitir"/);
  const offline = phonesFrom(`List of devices attached\n${A} offline transport_id:2\n`);
  assert.throws(() => pickPhone(offline, OPTS), /^Error: \[sem-celular\] Galaxy A55 \(R5CT11111111\) está "offline"/);
});

test('no phone in config.json: the only phone in adb, and device when there are several', () => {
  assert.deepEqual(NONE, { phones: {}, fallback: '' });
  const phones = phonesFrom(OUT);
  assert.throws(() => pickPhone(phones, NONE),
    /^Error: \[varios-celulares\] Mais de um celular conectado: SM-A556E \(R5CT11111111\), moto-g84-5G \(XM0TEST00001\)\. Passe device="<serial ou nome>"\.$/);
  assert.equal(pickPhone(phones.slice(0, 1), NONE).serial, A);
  assert.equal(pickPhone(phones.slice(1), NONE).serial, B);
  assert.equal(pickPhone(phones, { ...NONE, want: 'moto' }).serial, B, 'a piece of the model');
  assert.equal(pickPhone(phones, { ...NONE, want: A }).serial, A);
  const oneReady = phonesFrom(`List of devices attached\n${A} device model:SM_A556E\n${B} unauthorized\n`);
  assert.equal(pickPhone(oneReady, NONE).serial, A, 'a phone still asking for authorization does not count');
  const notReady = phonesFrom(`List of devices attached\n${B} unauthorized\n`);
  assert.throws(() => pickPhone(notReady, NONE), /^Error: \[nao-autorizado\] Android \(XM0TEST00001\) pede autorização/);
  assert.throws(() => pickPhone([], NONE), /^Error: \[sem-celular\] Nenhum celular no adb\./);
});

test('a name that fits two phones picks the one it names exactly; the same model needs the serial', () => {
  const config = normalizeConfig({ phones: [{ serial: A, name: 'Galaxy A55' }, { serial: C, name: 'Galaxy A55 de testes' }] });
  const opts = { phones: phonesTable(config), fallback: defaultSerial(config) };
  const phones = phonesFrom(`List of devices attached\n${A} device model:SM_A556E\n${C} device model:SM_A556E\n`);
  assert.equal(pickPhone(phones, { ...opts, want: 'Galaxy A55' }).serial, A);
  assert.equal(pickPhone(phones, { ...opts, want: 'galaxy a55 de testes' }).serial, C);
  assert.equal(pickPhone(phones, { ...opts, want: 'testes' }).serial, C);
  assert.throws(() => pickPhone(phones, { ...opts, want: 'SM-A556E' }), /^Error: \[varios-celulares\] "SM-A556E" serve para mais de um celular: .*Passe o serial\.$/);
  assert.equal(wantedSerial('Galaxy A55', opts), A);
});

test('a phone that config.json does not list works by serial or model, and never as the default', () => {
  const phones = phonesFrom(`${OUT}${C}  device product:a35xxx model:SM_A356E device:a35x transport_id:9\n`);
  assert.equal(pick(phones, C).serial, C);
  assert.equal(pick(phones, 'a356').serial, C);
  assert.equal(pickPhone(phones, OPTS).serial, A);
});

test('names, matches and the serial wanted even when the phone is away', () => {
  const [a, b] = phonesFrom(OUT);
  assert.equal(phoneLabel(a, OPTS.phones), 'Galaxy A55 SM-A556E (R5CT11111111)');
  assert.equal(phoneLabel(b, OPTS.phones), 'Moto de testes moto-g84-5G (XM0TEST00001)');
  assert.equal(phoneLabel(a), 'SM-A556E (R5CT11111111)');
  assert.equal(phoneLabel({ serial: 'X1', model: '', name: 'a55x', links: [] }), 'a55x (X1)');
  assert.ok(phoneMatches(a, 'a556'));
  assert.ok(!phoneMatches(b, 'a556'));
  assert.ok(phoneMatches(b, 'de testes', OPTS.phones));
  assert.ok(!phoneMatches(b, 'de testes'), 'the name comes from config.json');
  assert.equal(wantedSerial('', OPTS), A);
  assert.equal(wantedSerial('', NONE), null);
  assert.equal(wantedSerial('Moto', OPTS), B);
  assert.equal(wantedSerial('xm0test00001', OPTS), B);
  assert.equal(wantedSerial('Galaxy', { phones: { A1: { name: 'Galaxy A55' }, B2: { name: 'Galaxy A35' } } }), null, 'a name that fits two phones');
  assert.equal(wantedSerial('ZY22ABCDEF', OPTS), 'ZY22ABCDEF');
  assert.equal(wantedSerial('pixel', OPTS), null);
});

test('mDNS services and the address behind a Wi-Fi link', () => {
  const services = parseMdns(`List of discovered mdns services
adb-${A}-AeAdST\t_adb-tls-connect._tcp\t192.0.2.9:42155
adb-${B}-x1Y2z3\t_adb-tls-pairing._tcp.\t192.0.2.12:37123
`);
  assert.deepEqual(services, [
    { instance: `adb-${A}-AeAdST`, type: '_adb-tls-connect._tcp', address: '192.0.2.9:42155', serial: A },
    { instance: `adb-${B}-x1Y2z3`, type: '_adb-tls-pairing._tcp', address: '192.0.2.12:37123', serial: B },
  ]);
  const [a, b] = phonesFrom(OUT);
  assert.equal(addressOf(a.links[1], services), '192.0.2.9:42155');
  assert.equal(linkLabel(a.links[1], services), 'Wi-Fi 192.0.2.9:42155');
  assert.equal(linkLabel(b.link), 'Wi-Fi 192.0.2.12:34985');
  assert.equal(linkLabel(a.link), 'USB');
  assert.equal(linkLabel(a.links[1]), 'Wi-Fi');
});

test('the summary for scripts: phones in adb, then listed phones heard only on the network or away', () => {
  const services = parseMdns('adb-ZZ9-Ab12Cd  _adb-tls-connect._tcp  192.0.2.20:40001');
  const config = normalizeConfig({ phones: [{ serial: A, name: 'Galaxy A55' }, { serial: 'ZZ9', name: 'Tablet', model: 'SM-X200' }, { serial: 'YY8', name: 'Antigo' }] });
  const rows = phoneSummary(phonesFrom(OUT), services, { phones: phonesTable(config), fallback: defaultSerial(config) });
  assert.deepEqual(rows.map((r) => [r.serial, r.name, r.state, r.transport, r.id]), [
    [A, 'Galaxy A55', 'device', 'usb', A],
    ['ZZ9', 'Tablet', 'mdns', null, null],
    ['YY8', 'Antigo', 'ausente', null, null],
    [B, 'moto-g84-5G', 'device', 'wifi', '192.0.2.12:34985'],
  ]);
  assert.ok(rows[0].default && rows[0].known && !rows[3].known);
  assert.equal(rows[1].model, 'SM-X200', 'a phone away keeps the model config.json has');
  assert.equal(rows[1].mdns, '192.0.2.20:40001');
  assert.deepEqual(rows[0].links.map((l) => l.transport), ['usb', 'wifi']);
  assert.equal(rows[3].links.find((l) => l.state === 'device').address, '192.0.2.12:34985');
  assert.deepEqual(Object.keys(rows[0]), ['serial', 'name', 'model', 'known', 'default', 'state', 'id', 'transport', 'links', 'mdns']);

  const bare = phoneSummary(phonesFrom(OUT), [], NONE);
  assert.deepEqual(bare.map((r) => [r.serial, r.known, r.default]), [[A, false, false], [B, false, false]], 'no phone configured: none is the default');
});

test('phones --details: the brand, the Android version and the market name the brand keeps', () => {
  const cmd = detailsCommand();
  assert.match(cmd, /^for p in ro\.product\.manufacturer ro\.build\.version\.release ro\.product\.marketname /);
  assert.ok(cmd.endsWith('; do echo "$p=$(getprop $p)"; done'));
  assert.deepEqual(
    parseDetails('ro.product.manufacturer=Xiaomi\r\nro.build.version.release=13\r\nro.product.marketname=\r\nro.product.vendor.marketname=Poco Teste\r\n'),
    { manufacturer: 'Xiaomi', android: '13', marketName: 'Poco Teste' },
  );
  assert.deepEqual(parseDetails('ro.product.manufacturer=samsung\nro.build.version.release=16\n'), { manufacturer: 'samsung', android: '16', marketName: '' });
  assert.deepEqual(parseDetails(''), { manufacturer: '', android: '', marketName: '' });
  assert.deepEqual(NO_DETAILS, { manufacturer: null, android: null, marketName: null });
});
