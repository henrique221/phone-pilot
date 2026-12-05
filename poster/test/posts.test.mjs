import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { normalizeConfig } from '../../server/lib/config.mjs';
import { listQueue, movePost, parsePostContent, parseWhen, postKey, readPost, validatePost } from '../lib/posts.mjs';
import { baseConfig, cleanup, makeHome, minutes, NOW, queueDir, writeFile, writePost } from './helpers.mjs';

const homes = [];
const home = (change) => {
  const h = makeHome(change);
  homes.push(h);
  return h;
};
after(() => homes.forEach(cleanup));

const config = (change = () => {}) => {
  const raw = baseConfig();
  change(raw);
  return normalizeConfig(raw);
};

describe('post files', () => {
  test('a Markdown post: front matter keys, lists, quotes and comments; the text kept exactly', () => {
    const raw = '﻿---\r\n# a note for me\r\nnetwork: LinkedIn\r\naccount: "Minha Página: oficial"\r\nwhen: 2026-12-05 09:00  # local\r\nmedia:\r\n  - foto 1.png\r\n  - "sub/b.mp4"\r\n---\r\n\r\nOlá, mundo! ✨\r\n\r\n  indented line\r\nlast line   \r\n\r\n';
    const p = parsePostContent(raw, '.md');
    assert.deepEqual(p.problems, []);
    assert.equal(p.network, 'linkedin');
    assert.equal(p.account, 'Minha Página: oficial');
    assert.equal(p.when, '2026-12-05 09:00');
    assert.deepEqual(p.media, ['foto 1.png', 'sub/b.mp4']);
    assert.equal(p.text, 'Olá, mundo! ✨\n\n  indented line\nlast line');
  });

  test('inline media lists and single values', () => {
    assert.deepEqual(parsePostContent('---\nnetwork: x\nmedia: [a.png, "b, c.png"]\n---\nhi', '.md').media, ['a.png', 'b, c.png']);
    assert.deepEqual(parsePostContent('---\nnetwork: x\nmedia: a.png\n---\nhi', '.md').media, ['a.png']);
  });

  test('a JSON post, with media as a list or a single path', () => {
    const a = parsePostContent(JSON.stringify({ network: 'X', account: '@me', when: '2026-12-05 09:00', media: ['a.png'], text: 'Line 1\r\nLine 2\n' }), '.json');
    assert.deepEqual([a.network, a.account, a.when, a.media, a.text, a.problems], ['x', '@me', '2026-12-05 09:00', ['a.png'], 'Line 1\nLine 2', []]);
    assert.deepEqual(parsePostContent('{"network":"x","media":"a.png","text":"t"}', '.json').media, ['a.png']);
    assert.match(parsePostContent('{"network":', '.json').problems[0], /JSON inválido/);
    assert.match(parsePostContent('[]', '.json').problems[0], /objeto/);
  });

  test('a Markdown file without a front matter, or with an open one, is reported', () => {
    assert.match(parsePostContent('just text', '.md').problems[0], /cabeçalho/);
    assert.match(parsePostContent('---\nnetwork: x\ntext', '.md').problems[0], /fecha o cabeçalho/);
    assert.match(parsePostContent('---\nnetwork x\n---\ntext', '.md').problems[0], /não entende/);
  });
});

describe('when', () => {
  test('without a zone it is local time', () => {
    assert.equal(parseWhen('2026-12-05 09:00').date.getTime(), new Date(2026, 11, 5, 9, 0).getTime());
    assert.equal(parseWhen('2026-12-05T9:05:30').date.getTime(), new Date(2026, 11, 5, 9, 5, 30).getTime());
    assert.equal(parseWhen('2026-12-05').date.getTime(), new Date(2026, 11, 5).getTime());
  });

  test('with a zone it is that moment', () => {
    assert.equal(parseWhen('2026-12-05 12:00Z').date.toISOString(), '2026-12-05T12:00:00.000Z');
    assert.equal(parseWhen('2026-12-05 09:00 -03:00').date.toISOString(), '2026-12-05T12:00:00.000Z');
    assert.equal(parseWhen('2026-12-05T15:00+0300').date.toISOString(), '2026-12-05T12:00:00.000Z');
  });

  test('empty means no time; nonsense is an error', () => {
    assert.deepEqual(parseWhen(''), { date: null, error: '' });
    for (const bad of ['2026-13-01 10:00', '2026-02-30 10:00', '05/12/2026 09:00', '2026-12-05 25:00', 'amanhã']) {
      assert.match(parseWhen(bad).error, /when inválido/, bad);
    }
  });

  test('a post without when is due from the moment it was saved', () => {
    const h = home();
    const file = writePost(h, 'a.md', { network: 'x' }, 'hi', minutes(-30));
    const post = readPost(file);
    assert.equal(post.when, null);
    assert.equal(post.dueAt.getTime(), minutes(-30).getTime());
  });
});

describe('reading and checking', () => {
  test('media paths are relative to the post file, or absolute', () => {
    const h = home();
    const abs = writeFile(join(h, 'elsewhere', 'abs.png'), 'png');
    writeFile(join(queueDir(h), 'pics', 'rel.jpg'), 'jpg');
    const post = readPost(writePost(h, 'a.md', { network: 'x', media: ['pics/rel.jpg', abs, 'missing.png'] }, 'hi'));
    assert.deepEqual(post.media.map((m) => [m.path, m.kind, m.exists]), [
      [join(queueDir(h), 'pics', 'rel.jpg'), 'image', true],
      [abs, 'image', true],
      [join(queueDir(h), 'missing.png'), 'image', false],
    ]);
  });

  test('the key follows the network, the account and the text, not the file name', () => {
    assert.equal(postKey('x', '', 'hi'), postKey('x', '', 'hi'));
    assert.notEqual(postKey('x', '', 'hi'), postKey('threads', '', 'hi'));
    assert.notEqual(postKey('x', '', 'hi'), postKey('x', '@a', 'hi'));
    assert.notEqual(postKey('x', '', 'hi'), postKey('x', '', 'hi!'));
  });

  test('a good post has no problems', () => {
    const h = home();
    writeFile(join(queueDir(h), 'a.png'), 'png');
    const post = readPost(writePost(h, 'a.md', { network: 'linkedin', media: ['a.png'] }, 'Olá ✨'));
    assert.deepEqual(validatePost(post, config(), h), []);
  });

  test('network, text and media problems are all listed', () => {
    const h = home();
    writeFile(join(queueDir(h), 'doc.pdf'), 'pdf');
    const c = config();
    const problems = (fields, text = 'hi') => validatePost(readPost(writePost(h, 'p.md', fields, text)), c, h).join(' | ');
    assert.match(problems({}), /falta a rede/);
    assert.match(problems({ network: 'myspace' }), /rede desconhecida: "myspace"/);
    assert.match(problems({ network: 'facebook' }), /Facebook está desligada/);
    assert.match(problems({ network: 'x' }, ''), /não tem texto/);
    assert.match(problems({ network: 'x', media: ['nope.png'] }), /mídia não encontrada: nope.png/);
    assert.match(problems({ network: 'x', media: ['doc.pdf'] }), /tipo não aceito: doc.pdf/);
    assert.match(problems({ network: 'x', when: 'amanhã' }), /when inválido/);
  });

  test('apps that take typed captions get printable ASCII only, line breaks allowed', () => {
    const h = home();
    writeFile(join(queueDir(h), 'a.jpg'), 'jpg');
    const c = config();
    const check = (text) => validatePost(readPost(writePost(h, 'ig.md', { network: 'instagram', media: ['a.jpg'] }, text)), c, h);
    assert.deepEqual(check('Plain text\nsecond line #tag @who'), []);
    assert.match(check('Café ✨ “quotes”').join(), /só recebe texto ASCII.*é ✨ “ ”/);
  });

  test('Instagram and TikTok need media; YouTube one video and a short first line', () => {
    const h = home();
    writeFile(join(queueDir(h), 'a.jpg'), 'jpg');
    writeFile(join(queueDir(h), 'v.mp4'), 'mp4');
    const c = config();
    const check = (fields, text = 'Title') => validatePost(readPost(writePost(h, 'p.md', fields, text)), c, h).join(' | ');
    assert.match(check({ network: 'instagram' }), /precisa de pelo menos uma foto ou vídeo/);
    assert.match(check({ network: 'tiktok' }), /precisa de pelo menos uma foto ou vídeo/);
    assert.match(check({ network: 'youtube', media: ['a.jpg'] }), /precisa de um vídeo/);
    assert.match(check({ network: 'youtube', media: ['v.mp4', 'v.mp4'] }), /precisa de um vídeo/);
    assert.equal(check({ network: 'youtube', media: ['v.mp4'] }, 'Title\nDescription line'), '');
    assert.match(check({ network: 'youtube', media: ['v.mp4'] }, 'x'.repeat(101)), /passa de 100 caracteres \(101\)/);
  });

  test('the queue lists post files only, oldest due first', () => {
    const h = home();
    writePost(h, 'b.md', { network: 'x' }, 'no when, saved 30 min ago', minutes(-30));
    writePost(h, 'a.md', { network: 'x', when: '2026-12-05 09:00' }, 'due at 09:00');
    writePost(h, 'c.md', { network: 'x', when: '2026-12-05 11:00' }, 'later');
    writeFile(join(queueDir(h), 'd.json'), JSON.stringify({ network: 'x', when: '2026-12-05 08:00', text: 'json' }));
    writeFile(join(queueDir(h), 'notes.txt'), 'not a post');
    writeFile(join(queueDir(h), '~$draft.md'), 'office lock file');
    writeFile(join(queueDir(h), 'sub', 'e.md'), '---\nnetwork: x\n---\nin a subfolder');
    const posts = listQueue(queueDir(h), config(), h);
    assert.deepEqual(posts.map((p) => p.name), ['d.json', 'a.md', 'b.md', 'c.md']);
    assert.ok(posts.every((p) => Array.isArray(p.invalid) && p.invalid.length === 0));
  });
});

describe('moving a post out of the queue', () => {
  test('the post and the media beside it move together, keeping their layout', () => {
    const h = home();
    writeFile(join(queueDir(h), 'img', 'a.png'), 'png');
    const outside = writeFile(join(h, 'library', 'b.png'), 'png');
    const post = readPost(writePost(h, 'p.md', { network: 'x', media: ['img/a.png', outside] }, 'hi'));
    const done = join(h, 'posts', 'done');
    const moved = movePost(post, done, queueDir(h), { now: NOW });
    assert.equal(moved, join(done, 'p.md'));
    assert.ok(existsSync(join(done, 'img', 'a.png')) && !existsSync(join(queueDir(h), 'img', 'a.png')));
    assert.ok(existsSync(outside), 'media outside the queue stays where it is');
    assert.deepEqual(validatePost(readPost(moved), config(), h), [], 'its references still work');
  });

  test('media another queued post uses is copied, not moved', () => {
    const h = home();
    const shared = writeFile(join(queueDir(h), 'shared.png'), 'png');
    const post = readPost(writePost(h, 'p.md', { network: 'x', media: ['shared.png'] }, 'hi'));
    const done = join(h, 'posts', 'done');
    movePost(post, done, queueDir(h), { shared: new Set([shared.toLowerCase(), shared]), now: NOW });
    assert.ok(existsSync(shared) && existsSync(join(done, 'shared.png')));
  });

  test('a name already taken sends the set to a folder of its own, and outside references become absolute', () => {
    const h = home();
    const done = join(h, 'posts', 'done');
    writeFile(join(done, 'a.png'), 'an older post\'s picture');
    writeFile(join(queueDir(h), 'a.png'), 'png');
    const lib = writeFile(join(h, 'posts', 'library', 'c.png'), 'png');
    const md = readPost(writePost(h, 'p.md', { network: 'x', media: ['a.png', '../library/c.png'] }, 'hi'));
    const moved = movePost(md, done, queueDir(h), { now: NOW });
    assert.equal(moved, join(done, 'p-20261205-100000', 'p.md'));
    assert.equal(readFileSync(join(done, 'a.png'), 'utf8'), 'an older post\'s picture');
    const again = readPost(moved);
    assert.deepEqual(again.media.map((m) => m.path), [join(done, 'p-20261205-100000', 'a.png'), lib]);
    assert.deepEqual(validatePost(again, config(), h), []);

    writeFile(join(queueDir(h), 'a.png'), 'png');
    writeFile(join(queueDir(h), 'q.json'), JSON.stringify({ network: 'x', media: ['a.png', '../library/c.png'], text: 'hi' }));
    const json = movePost(readPost(join(queueDir(h), 'q.json')), done, queueDir(h), { now: NOW });
    assert.deepEqual(readPost(json).media.map((m) => m.exists), [true, true]);
    assert.deepEqual(JSON.parse(readFileSync(json, 'utf8')).media, ['a.png', lib]);
  });
});
