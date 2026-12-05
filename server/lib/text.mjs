// Text and key helpers for `adb shell input`. Pure, covered by test/text.test.mjs.

export function shQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

// `input text` only knows printable ASCII (its virtual keyboard map has nothing else).
export const TYPEABLE = /^[\x20-\x7E]*$/;

export function untypeable(s) {
  return [...new Set([...s].filter((ch) => ch !== '\n' && !TYPEABLE.test(ch)))];
}

const ASCII_MAP = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'",
  '“': '"', '”': '"', '„': '"', '″': '"',
  '–': '-', '—': '-', '−': '-', '‐': '-', '‑': '-',
  '…': '...', ' ': ' ', ' ': ' ', ' ': ' ', '​': '',
  '•': '-', '·': '-', '×': 'x', '→': '->', '←': '<-',
  '€': 'EUR ', '£': 'GBP ', '¥': 'JPY ', '°': ' degrees', '™': '(TM)', '®': '(R)',
  '©': '(c)', '½': '1/2', '¼': '1/4', '¾': '3/4', '≈': '~', '≤': '<=', '≥': '>=',
};

// Lossy: only for when the exact characters do not matter. share_text keeps them all.
export function asciiFallback(s) {
  return [...s]
    .map((ch) => {
      if (ch === '\n' || TYPEABLE.test(ch)) return ch;
      if (ASCII_MAP[ch] !== undefined) return ASCII_MAP[ch];
      const base = ch.normalize('NFKD').replace(/[̀-ͯ]/g, '');
      return TYPEABLE.test(base) ? base : '';
    })
    .join('');
}

// `input text` turns "%s" into a space, so spaces are sent as %s and a literal "%s" is split
// across two commands (the swap only happens inside one command).
export function inputTextCommands(line, chunk = 120) {
  const pieces = [];
  let rest = line;
  while (rest.length) {
    let cut = Math.min(chunk, rest.length);
    const pct = rest.slice(0, cut).indexOf('%s');
    if (pct >= 0) cut = pct + 1;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  return pieces.map((p) => `input text ${shQuote(p.replace(/ /g, '%s'))}`);
}

export const KEYS = {
  back: 4, home: 3, enter: 66, del: 67, backspace: 67, forward_del: 112, delete: 112, tab: 61,
  escape: 111, esc: 111, menu: 82, recents: 187, app_switch: 187, search: 84, wakeup: 224,
  sleep: 223, power: 26, volume_up: 24, volume_down: 25, mute: 164, space: 62,
  up: 19, down: 20, left: 21, right: 22, dpad_center: 23, move_home: 122, move_end: 123,
  page_up: 92, page_down: 93, paste: 279, copy: 278, cut: 277,
  ctrl: 113, ctrl_left: 113, shift: 59, shift_left: 59, alt: 57, alt_left: 57, meta: 117,
  a: 29, c: 31, v: 50, x: 52, z: 54,
};

export function keyCodes(spec) {
  return String(spec)
    .toLowerCase()
    .split('+')
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => {
      if (/^\d+$/.test(k)) return Number(k);
      const code = KEYS[k.replace(/^keycode_/, '')];
      if (code === undefined) throw new Error(`Tecla desconhecida "${k}". Conhecidas: ${Object.keys(KEYS).join(', ')} ou um número.`);
      return code;
    });
}
