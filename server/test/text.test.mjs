import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asciiFallback, inputTextCommands, keyCodes, shQuote, untypeable } from '../lib/text.mjs';

test('shell quoting survives single quotes', () => {
  assert.equal(shQuote("it's"), `'it'\\''s'`);
});

test('input text: spaces become %s and a literal %s is split across commands', () => {
  assert.deepEqual(inputTextCommands('50% off'), [`input text '50%%soff'`]);
  assert.deepEqual(inputTextCommands('a %s b'), [`input text 'a%s%'`, `input text 's%sb'`]);
  assert.deepEqual(inputTextCommands("don't"), [`input text 'don'\\''t'`]);
  const long = 'x'.repeat(250);
  assert.equal(inputTextCommands(long).length, 3);
});

test('input text one key at a time keeps spaces and a literal %s', () => {
  assert.deepEqual(inputTextCommands("a b'", 1), [`input text 'a'`, `input text '%s'`, `input text 'b'`, `input text ''\\'''`]);
  assert.deepEqual(inputTextCommands('%s', 1), [`input text '%'`, `input text 's'`]);
});

test('untypeable characters and the ASCII fallback', () => {
  assert.deepEqual(untypeable('plain text\nnext line'), []);
  assert.deepEqual(untypeable('it’s — café 🚀'), ['’', '—', 'é', '🚀']);
  assert.equal(asciiFallback('“Hi” — it’s 5… café → €3'), '"Hi" - it\'s 5... cafe -> EUR 3');
  assert.equal(asciiFallback('ok 🚀'), 'ok ');
});

test('key names, numbers and combinations', () => {
  assert.deepEqual(keyCodes('back'), [4]);
  assert.deepEqual(keyCodes('KEYCODE_ENTER'), [66]);
  assert.deepEqual(keyCodes('ctrl+a'), [113, 29]);
  assert.deepEqual(keyCodes('224'), [224]);
  assert.throws(() => keyCodes('nope'), /Tecla desconhecida "nope"/);
});
