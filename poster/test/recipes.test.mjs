import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { DEFAULT_NETWORKS, normalizeConfig } from '../../server/lib/config.mjs';
import { FINAL_STEPS, PLACEHOLDERS, RECIPES_DIR, recipeFile, renderGuide } from '../lib/recipes.mjs';
import { baseConfig, cleanup, makeHome, writeFile } from './helpers.mjs';

const homes = [];
after(() => homes.forEach(cleanup));
const newHome = () => {
  const h = makeHome();
  homes.push(h);
  return h;
};

const bundled = readdirSync(RECIPES_DIR).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
const allOn = () => {
  const raw = baseConfig();
  for (const n of Object.values(raw.posting.networks)) n.enabled = true;
  raw.posting.networks.linkedin.account = '';
  return normalizeConfig(raw);
};
const STATUSES = ['posted', 'already_posted', 'rehearsed', 'failed', 'blocked'];

describe('the bundled guides', () => {
  test('one for every network the config knows, and nothing else', () => {
    assert.deepEqual(bundled, Object.keys(DEFAULT_NETWORKS).sort());
  });

  test('they use only the placeholders the renderer fills', () => {
    for (const name of bundled) {
      const body = readFileSync(join(RECIPES_DIR, `${name}.md`), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
      const used = [...body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
      for (const p of used) assert.ok(PLACEHOLDERS.includes(p), `${name}.md uses {{${p}}}`);
      for (const p of ['final_step', 'common_rules', 'caption_rule', 'author_rule', 'phone']) assert.ok(used.includes(p), `${name}.md misses {{${p}}}`);
    }
  });

  test('UTF-8 without BOM, and an editor note on top', () => {
    for (const name of bundled) {
      const raw = readFileSync(join(RECIPES_DIR, `${name}.md`));
      assert.notDeepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${name}.md has a BOM`);
      assert.ok(raw.toString('utf8').startsWith('<!--'), `${name}.md`);
    }
    for (const name of bundled.filter((n) => n !== 'linkedin')) {
      assert.match(readFileSync(join(RECIPES_DIR, `${name}.md`), 'utf8'), /^<!--[^]*?\bUntested\b/i, `${name}.md says it is untested`);
    }
  });

  for (const name of bundled) {
    test(`${name}: every step, with and without an account and a phone, renders completely`, () => {
      const config = allOn();
      const home = newHome();
      for (const step of Object.keys(FINAL_STEPS)) {
        for (const account of ['', 'Conta Teste']) {
          for (const phone of ['', 'PHONE0002']) {
            const guide = renderGuide(name, config, { home, account, step, phone });
            const where = `${name}/${step}/${account || '-'}/${phone || '-'}`;
            assert.doesNotMatch(guide, /\{\{|\}\}/, where);
            assert.doesNotMatch(guide, /<!--|-->/, where);
            assert.ok(guide.includes(FINAL_STEPS[step]), `${where}: final step`);
            for (const other of Object.keys(FINAL_STEPS).filter((s) => s !== step)) assert.ok(!guide.includes(FINAL_STEPS[other]), `${where}: ${other}`);
            assert.match(guide.split('\n')[0], new RegExp(`^# (Post on|Upload a video to) ${config.posting.networks[name].label} from the phone$`), where);
            assert.match(guide, /Whenever you stop, at any step/, where);
            assert.match(guide, /from the album "Claude"/, where);
            for (const s of STATUSES) assert.match(guide, new RegExp(`^- "${s}":`, 'm'), `${where}: status ${s}`);
            if (account) assert.match(guide, /Post as "Conta Teste"/, where);
            else assert.match(guide, /Post with the account signed in to the app/, where);
            if (phone) assert.match(guide, /Phone: PHONE0002 \(pass device="PHONE0002" on every tool call\)/, where);
            else assert.match(guide, /Phone: the default phone \(leave device out\)/, where);
          }
        }
      }
    });
  }

  test('a guide fits on the Windows command line with room to spare', () => {
    const config = allOn();
    const home = newHome();
    for (const name of bundled) assert.ok(renderGuide(name, config, { home, step: 'publish' }).length < 15000, name);
  });
});

describe('filling in', () => {
  test('the account of the network in config.json, unless the post names one', () => {
    const home = newHome();
    const config = normalizeConfig(baseConfig());
    assert.match(renderGuide('linkedin', config, { home }), /Post as "Página Teste"/);
    assert.match(renderGuide('linkedin', config, { home, account: 'Outra Página' }), /Post as "Outra Página"/);
  });

  test('how the text goes in: the share screen, the app package or typed ASCII', () => {
    const home = newHome();
    writeFile(join(home, 'recipes', 'mastodon.md'), '\ufeff<!-- a note -->\n{{caption_rule}}\n{{nope}}\n');
    const raw = baseConfig();
    raw.posting.networks.mastodon = { enabled: true, package: 'org.example.social', asciiCaptionOnly: false };
    const config = normalizeConfig(raw);
    assert.match(renderGuide('x', config, { home }), /share_text activity=com\.twitter\.android\/com\.twitter\.composer\.ComposerActivity/);
    assert.match(renderGuide('instagram', config, { home }), /must be printable ASCII/);
    const own = renderGuide('Mastodon', config, { home });
    assert.match(own, /^Put the text in with share_text package=org\.example\.social \(Android may ask/);
    assert.ok(own.endsWith('{{nope}}'), 'an unknown placeholder is left for the editor to see');
  });

  test('the album named in config.json', () => {
    const home = newHome();
    const raw = baseConfig();
    raw.media.album = 'Postagens';
    assert.match(renderGuide('x', normalizeConfig(raw), { home }), /from the album "Postagens"/);
  });

  test('a final step given as text is used as is', () => {
    const home = newHome();
    assert.match(renderGuide('x', normalizeConfig(baseConfig()), { home, step: 'Stop before the final button.' }), /Stop before the final button\./);
  });
});

describe('finding the guide', () => {
  const home = 'C:\\h';
  const config = (recipe) => {
    const raw = baseConfig();
    raw.posting.networks.x.recipe = recipe;
    return normalizeConfig(raw);
  };
  const has = (...paths) => (p) => paths.includes(p);
  const named = join(home, 'recipes', 'mine.md');
  const absolute = 'D:\\guides\\x.md';
  const homeCopy = join(home, 'recipes', 'x.md');
  const bundledX = join(RECIPES_DIR, 'x.md');

  test('the file config.json names, then <home>\\recipes, then the bundled one', () => {
    assert.equal(recipeFile('x', config('mine.md'), home, has(named, homeCopy, bundledX)), named);
    assert.equal(recipeFile('x', config(absolute), home, has(absolute, homeCopy, bundledX)), absolute);
    assert.equal(recipeFile('x', config('mine.md'), home, has(homeCopy, bundledX)), homeCopy);
    assert.equal(recipeFile('x', config(''), home, has(bundledX)), bundledX);
    assert.equal(recipeFile('x', config(''), home, has()), null);
  });

  test('a copy in <home>\\recipes replaces the bundled guide', () => {
    const h = newHome();
    writeFile(join(h, 'recipes', 'threads.md'), '<!-- mine -->\nMy own guide for {{network}}. {{final_step}}\n');
    assert.equal(renderGuide('threads', normalizeConfig(baseConfig()), { home: h, step: 'publish' }), `My own guide for Threads. ${FINAL_STEPS.publish}`);
  });

  test('an unknown network, one that is off, and one without a guide', () => {
    const h = newHome();
    const raw = baseConfig();
    raw.posting.networks.bluesky = { enabled: true };
    const config2 = normalizeConfig(raw);
    assert.throws(() => renderGuide('myspace', config2, { home: h }), /^Error: \[sem-rede\] Rede desconhecida: "myspace"/);
    assert.throws(() => renderGuide('facebook', config2, { home: h }), /Facebook está desligada no config\.json \(posting\.networks\.facebook\.enabled\)/);
    assert.throws(() => renderGuide('bluesky', config2, { home: h }), /Não há guia de postagem para bluesky\. Crie .*bluesky\.md/);
  });
});
