// Which phone an action goes to. adb lists every connection on its own line, so a phone plugged in by USB
// that is also reachable over Wi-Fi shows twice: by its serial, and by ip:port or an mDNS service name
// (wireless debugging). Here the lines are grouped by the phone's own serial: USB while it works, Wi-Fi
// when the cable comes out. Pure functions; the adb calls live in adb.mjs and server.mjs.
// `phones` is the table phonesTable() makes from config.json ({ [serial]: { name, role, ports } }) and `fallback`
// the default phone's serial; both are empty when no phone is configured.

const MDNS_ID = /^adb-(.+)-[^-.]+\._adb-tls-connect\._tcp\.?$/;
const TCP_ID = /:\d+$/;
const FIELDS = new Set(['usb', 'product', 'model', 'device', 'transport_id']);
const READINESS = ['device', 'unauthorized', 'authorizing', 'connecting', 'offline'];
const CHECK = 'Confira o cabo USB e, no celular, Opções do desenvolvedor > Depuração USB (ou Depuração sem fio, na mesma rede do PC).';
const STOP = 'Avise o usuário em vez de tentar outra ferramenta.';

export function transportOf(id) {
  if (MDNS_ID.test(id) || id.includes('._adb-tls-connect.') || TCP_ID.test(id)) return 'wifi';
  return /^emulator-\d+$/.test(id) ? 'emulator' : 'usb';
}

// The phone's own serial when the adb id carries it: the USB serial, or the one inside an mDNS name.
// An ip:port says nothing about the phone, so null: the caller asks the phone (getprop ro.serialno).
export function serialFromId(id) {
  const m = MDNS_ID.exec(id);
  if (m) return m[1];
  return transportOf(id) === 'wifi' ? null : id;
}

// One line of `adb devices -l`: "R5CT11111111  device product:a55xx model:SM_A556E device:a55x transport_id:2".
export function parseDeviceLine(line) {
  const [id, ...rest] = line.trim().split(/\s+/);
  const state = [];
  const props = {};
  for (const token of rest) {
    const i = token.indexOf(':');
    if (i > 0 && FIELDS.has(token.slice(0, i))) props[token.slice(0, i)] = token.slice(i + 1);
    else if (!Object.keys(props).length) state.push(token);
  }
  return {
    id,
    state: state.join(' ') || 'unknown',
    transport: transportOf(id),
    serial: serialFromId(id),
    model: props.model || '',
    product: props.product || '',
    name: props.device || '',
    transportId: props.transport_id || '',
  };
}

export function parseDevices(out) {
  const lines = String(out).split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('List of devices'));
  return lines.slice(start + 1).map((l) => l.trim()).filter((l) => l && !l.startsWith('*')).map(parseDeviceLine);
}

// `adb mdns services`: "adb-R5CT11111111-AbCdEf	_adb-tls-connect._tcp	192.0.2.10:42155".
export function parseMdns(out) {
  return String(out).split(/\r?\n/).map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length >= 3 && c[1].startsWith('_adb'))
    .map(([instance, type, address]) => ({
      instance,
      type: type.replace(/\.$/, ''),
      address,
      serial: /^adb-(.+)-[^-]+$/.exec(instance)?.[1] || null,
    }));
}

// A working link before a broken one, USB before Wi-Fi.
function rank(link) {
  const r = READINESS.indexOf(link.state);
  return (r < 0 ? READINESS.length : r) * 2 + (link.transport === 'usb' ? 0 : 1);
}

// Entries with the same serial become one phone; `link` is the connection to use. An entry whose serial
// is still unknown (null) stays a phone of its own, named by its adb id.
export function groupPhones(entries) {
  const bySerial = new Map();
  for (const e of entries) {
    const key = e.serial || e.id;
    if (!bySerial.has(key)) bySerial.set(key, []);
    bySerial.get(key).push(e);
  }
  return [...bySerial].map(([serial, links]) => {
    links.sort((a, b) => rank(a) - rank(b));
    const first = (k) => links.find((l) => l[k])?.[k] || '';
    return { serial, links, link: links[0], state: links[0].state, model: first('model'), product: first('product'), name: first('name') };
  });
}

export function phoneLabel(p, phones = {}) {
  const model = p.model.replace(/_/g, '-');
  const name = [phones[p.serial]?.name, model].filter(Boolean).join(' ') || p.name || 'Android';
  return `${name} (${p.serial})`;
}

// The ip:port behind a Wi-Fi link: the id itself, or the address the mDNS service announces.
export function addressOf(link, services = []) {
  if (TCP_ID.test(link.id)) return link.id;
  const instance = link.id.split('._adb-tls-connect')[0];
  return services.find((s) => s.instance === instance)?.address || '';
}

export function linkLabel(link, services = []) {
  if (link.transport === 'usb') return 'USB';
  if (link.transport === 'emulator') return 'emulador';
  const at = addressOf(link, services);
  return `Wi-Fi${at ? ` ${at}` : ''}`;
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// want: a serial, an adb id, a name from config.json or part of it, or part of the model ("A556", "SM-A556E").
export function phoneMatches(p, want, phones = {}) {
  const w = norm(want);
  if (!w) return false;
  if (norm(p.serial) === w || p.links.some((l) => norm(l.id) === w)) return true;
  return [p.model, p.product, p.name, phones[p.serial]?.name].some((s) => s && norm(s).includes(w));
}

// Among several phones a name fits, the one it names exactly ("Galaxy A55" next to "Galaxy A55 de testes").
function exactly(pool, want, names) {
  if (pool.length < 2) return pool;
  const w = norm(want);
  const exact = pool.filter((p) => names(p).some((s) => s && norm(s) === w));
  return exact.length === 1 ? exact : pool;
}

// The serial a device argument points to even when that phone is not connected, to look for it on Wi-Fi.
export function wantedSerial(want, { phones = {}, fallback = '' } = {}) {
  if (!want) return fallback || null;
  const w = norm(want);
  const listed = Object.entries(phones).map(([serial, k]) => ({ serial, name: k.name }));
  const hits = exactly(listed.filter((k) => norm(k.serial) === w || norm(k.name).includes(w)), want, (k) => [k.serial, k.name]);
  if (hits.length === 1) return hits[0].serial;
  return !hits.length && /^[a-z0-9]{8,}$/i.test(want) ? want : null;
}

// The phone for an action. want is the tool's device argument (or BORGES_ANDROID_SERIAL); with none, the
// default phone and only it: another phone only when asked for, so a post never leaves from the wrong one.
// With no default (no phone in config.json), the only phone in adb.
export function pickPhone(list, { want = '', fallback = '', phones = {} } = {}) {
  const label = (p) => phoneLabel(p, phones);
  const seen = list.length ? ` Conectados: ${list.map((p) => `${label(p)} [${p.state}]`).join(', ')}.` : '';
  let pool;
  if (want) {
    pool = exactly(list.filter((p) => phoneMatches(p, want, phones)), want, (p) => [p.serial, phones[p.serial]?.name, p.model, p.name]);
    if (pool.length > 1) throw new Error(`[varios-celulares] "${want}" serve para mais de um celular: ${pool.map(label).join(', ')}. Passe o serial.`);
    if (!pool.length) throw new Error(`[sem-celular] Nenhum celular "${want}" no adb.${seen} ${CHECK} ${STOP}`);
  } else if (fallback) {
    pool = list.filter((p) => p.serial === fallback);
    if (!pool.length) {
      const name = phones[fallback]?.name ? `${phones[fallback].name} (${fallback})` : fallback;
      const other = list.length ? ' Outro celular só com device="<nome ou serial>", e só quando o usuário pedir.' : '';
      throw new Error(`[sem-celular] O celular padrão, ${name}, não está no adb, nem pelo cabo nem pelo Wi-Fi.${seen}${other} ${CHECK} ${STOP}`);
    }
  } else {
    pool = list.filter((p) => p.state === 'device');
    if (pool.length > 1) throw new Error(`[varios-celulares] Mais de um celular conectado: ${pool.map(label).join(', ')}. Passe device="<serial ou nome>".`);
    if (!pool.length) pool = list;
    if (!pool.length) throw new Error(`[sem-celular] Nenhum celular no adb. ${CHECK} ${STOP}`);
  }
  const p = pool[0];
  // Naming one connection exactly (its ip:port or mDNS name) uses that one while it works.
  const exact = want ? p.links.find((l) => l.state === 'device' && norm(l.id) === norm(want)) : null;
  if (exact) return { ...p, link: exact, state: exact.state };
  if (p.state === 'device') return p;
  if (p.state === 'unauthorized') {
    throw new Error(`[nao-autorizado] ${label(p)} pede autorização: o dono do celular precisa tocar em "Permitir" no aviso de depuração que aparece nele.`);
  }
  throw new Error(`[sem-celular] ${label(p)} está "${p.state}" no adb. Reconecte o cabo ou ligue de novo a Depuração sem fio. ${STOP}`);
}

// For scripts such as the tray icon (`node server.mjs phones`): every phone in adb, then the phones in
// config.json that are not, "mdns" when they announce wireless debugging and "ausente" otherwise. A script
// passes serial back as the device argument.
export function phoneSummary(list, services = [], { phones = {}, fallback = '' } = {}) {
  const heard = (serial) => services.find((s) => s.serial === serial && s.type === '_adb-tls-connect._tcp')?.address || null;
  const rows = list.map((p) => {
    const model = p.model.replace(/_/g, '-');
    return {
      serial: p.serial,
      name: phones[p.serial]?.name || model || p.name || p.serial,
      model,
      known: Boolean(phones[p.serial]),
      default: Boolean(fallback) && p.serial === fallback,
      state: p.state,
      id: p.link.id,
      transport: p.link.transport,
      links: p.links.map((l) => ({ id: l.id, transport: l.transport, state: l.state, address: l.transport === 'wifi' ? addressOf(l, services) || null : null })),
      mdns: heard(p.serial),
    };
  });
  for (const [serial, k] of Object.entries(phones)) {
    if (rows.some((r) => r.serial === serial)) continue;
    const address = heard(serial);
    rows.push({ serial, name: k.name, model: k.model || '', known: true, default: serial === fallback, state: address ? 'mdns' : 'ausente', id: null, transport: null, links: [], mdns: address });
  }
  const listed = Object.keys(phones);
  const place = (r) => (r.default ? -1 : r.known ? listed.indexOf(r.serial) : listed.length);
  return rows.sort((a, b) => place(a) - place(b));
}

// What `phones --details` reads from each phone that answers: the first property that has a value. Market names
// live in a different property on each brand (Xiaomi, Huawei/Honor, OPPO/OnePlus); Samsung has none.
export const DETAIL_PROPS = {
  manufacturer: ['ro.product.manufacturer'],
  android: ['ro.build.version.release'],
  marketName: ['ro.product.marketname', 'ro.product.vendor.marketname', 'ro.config.marketing_name', 'ro.vendor.oplus.market.name', 'ro.oppo.market.name'],
};

export const NO_DETAILS = { manufacturer: null, android: null, marketName: null };

// One shell line that prints "property=value" for each property above.
export function detailsCommand() {
  const props = [...new Set(Object.values(DETAIL_PROPS).flat())];
  return `for p in ${props.join(' ')}; do echo "$p=$(getprop $p)"; done`;
}

export function parseDetails(out) {
  const values = {};
  for (const line of String(out ?? '').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) values[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return Object.fromEntries(Object.entries(DETAIL_PROPS).map(([key, props]) => [key, props.map((p) => values[p]).find(Boolean) || '']));
}
