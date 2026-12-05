import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { FINAL_STEPS } from '../../poster/lib/recipes.mjs';
import { normalizeConfig } from '../lib/config.mjs';
import { configuredPhone, postGuide, postingInstructions, postingPlan, postingPolicy } from '../lib/posting.mjs';

const A = 'R5CT11111111';
const B = 'XM0TEST00001';
const PHONES = [{ serial: A, name: 'Galaxy A55', use: 'Posts e uso diário' }, { serial: B, name: 'Moto de testes' }];
const config = (posting = {}, more = {}) => normalizeConfig({
  phones: PHONES,
  ...more,
  posting: { fallbackPhones: ['Moto de testes', 'Galaxy A55', 'moto'], networks: { linkedin: { account: 'Minha Página' }, tiktok: { enabled: false } }, ...posting },
});
const CONFIG = config();

let home;
before(() => {
  home = mkdtempSync(join(tmpdir(), 'borges-android-guias-'));
  mkdirSync(join(home, 'recipes'));
  writeFileSync(join(home, 'recipes', 'linkedin.md'), [
    '<!-- Nota para quem edita o guia. -->',
    '# Post on {{network}}',
    'Phone: {{phone}}',
    'Account: {{account}}',
    'Album: {{album}}',
    'Last: {{final_step}}',
    '',
  ].join('\n'));
});
after(() => rmSync(home, { recursive: true, force: true, maxRetries: 10 }));

test('the posting phone: device, else posting.phone, else the default; fallbacks once each, never the main one', () => {
  assert.deepEqual(postingPlan(CONFIG), { main: { name: 'Galaxy A55', serial: A }, fallbacks: [{ name: 'Moto de testes', serial: B }] });
  assert.deepEqual(postingPlan(CONFIG, B), { main: { name: 'Moto de testes', serial: B }, fallbacks: [{ name: 'Galaxy A55', serial: A }] });
  assert.deepEqual(postingPlan(config({ phone: 'Moto de testes' })).main, { name: 'Moto de testes', serial: B });
  assert.deepEqual(postingPlan(CONFIG, 'R5CT22222222'), {
    main: { name: 'R5CT22222222', serial: '' },
    fallbacks: [{ name: 'Moto de testes', serial: B }, { name: 'Galaxy A55', serial: A }],
  }, 'a phone config.json does not list');
  assert.deepEqual(postingPlan(normalizeConfig({})), { main: null, fallbacks: [] });
  assert.equal(configuredPhone(CONFIG, 'galaxy a55').serial, A);
  assert.equal(configuredPhone(CONFIG, 'Galaxy'), CONFIG.phones[0], 'a piece of one name');
  assert.equal(configuredPhone(CONFIG, ''), null);
});

test('the posting paragraph of the instructions follows config.json', () => {
  const text = postingInstructions(CONFIG);
  assert.ok(text.startsWith('Social posts: every post on a social network goes through the phone\'s apps. Call post_guide'));
  assert.ok(text.includes('Posting phone: "Galaxy A55" (device="R5CT11111111"); when it is unavailable (not in adb, unauthorized, locked, busy), "Moto de testes" (device="XM0TEST00001").'));
  assert.ok(text.includes('Networks on: linkedin (as "Minha Página"), x, threads, facebook, instagram, youtube.'));
  assert.ok(text.includes('On instagram, youtube the caption is typed in the app, so printable ASCII only.'));
  assert.ok(text.endsWith('wait for their OK in this conversation.'));

  assert.ok(postingInstructions(config({ needsApproval: false })).endsWith('(posting.needsApproval is false).'));
  assert.ok(postingInstructions(config({ throughPhone: false })).startsWith('Social posts: posting.throughPhone is off in config.json'));
  assert.ok(postingInstructions(normalizeConfig({})).includes('Posting phone: the only phone connected to adb (config.json lists none). If no posting phone'));
});

test('the policy post_guide puts above the guide', () => {
  assert.equal(postingPolicy(CONFIG), [
    'Posting policy (config.json):',
    '- Phone: "Galaxy A55" (device="R5CT11111111"). Pass this device to every tool of this post.',
    '- If it is unavailable (not in adb, unauthorized, locked, busy with another session): "Moto de testes" (device="XM0TEST00001"), with the same steps.',
    '- Approval: before the final button, show the user the author, the text and the media (a screenshot) and wait for their OK in this conversation.',
  ].join('\n'));
  const solo = postingPolicy(normalizeConfig({ phones: [{ serial: A }], posting: { needsApproval: false } }));
  assert.ok(solo.includes('- No fallback phone: if it is unavailable, stop and tell the user.'));
  assert.ok(solo.includes('- Approval: config.json does not ask for one (posting.needsApproval is false), so publish what the user asked for.'));
});

test('post_guide: the policy, then the network\'s guide ending in the user\'s OK', async () => {
  const out = await postGuide(CONFIG, { network: 'linkedin', home });
  const [policy, guide] = out.split('\n\n');
  assert.equal(policy, postingPolicy(CONFIG));
  assert.equal(guide, [
    '# Post on LinkedIn',
    'Phone: R5CT11111111 (pass device="R5CT11111111" on every tool call)',
    'Account: "Minha Página"',
    'Album: Claude',
    `Last: ${FINAL_STEPS.approval}`,
  ].join('\n'));
  assert.ok(!out.includes('Nota para quem edita'));
});

test('post_guide: with needsApproval false the last step publishes', async () => {
  const out = await postGuide(config({ needsApproval: false }), { network: 'LinkedIn', home });
  assert.ok(out.endsWith(`Last: ${FINAL_STEPS.publish}`));
  assert.ok(!out.includes(FINAL_STEPS.approval));
});

test('post_guide: the account, the phone and the album the call or config.json names', async () => {
  const out = await postGuide(config({}, { media: { album: 'Posts' } }), { network: 'linkedin', account: 'Outra Página', device: 'moto', home });
  assert.ok(out.includes('- Phone: "Moto de testes" (device="XM0TEST00001").'));
  assert.ok(out.includes('Phone: XM0TEST00001 (pass device="XM0TEST00001" on every tool call)'));
  assert.ok(out.includes('Account: "Outra Página"'));
  assert.ok(out.includes('Album: Posts'));

  const none = await postGuide(normalizeConfig({}), { network: 'linkedin', home });
  assert.ok(none.includes('- Phone: the only phone connected to adb (config.json lists none).'));
  assert.ok(none.includes('Phone: the default phone (leave device out)'));
  assert.ok(none.includes('Account: the account signed in to the app'));
});

test('post_guide: with throughPhone off it says so first, and still gives the guide', async () => {
  const out = await postGuide(config({ throughPhone: false }), { network: 'linkedin', home });
  assert.ok(out.startsWith('Posting policy (config.json):\n- posting.throughPhone is off in config.json: posts do not have to go through the phone.'));
  assert.ok(out.includes('# Post on LinkedIn'));
});

test('post_guide: a network that is off, unknown, missing or without a guide is an error', async () => {
  await assert.rejects(postGuide(CONFIG, { network: 'tiktok', home }), /^Error: \[sem-rede\] TikTok está desligada no config\.json \(posting\.networks\.tiktok\.enabled\)\.$/);
  await assert.rejects(postGuide(CONFIG, { network: 'orkut', home }), /^Error: \[sem-rede\] Rede desconhecida: "orkut"\. As do config\.json: linkedin, x, threads, facebook, instagram, tiktok, youtube\.$/);
  await assert.rejects(postGuide(CONFIG, { network: ' ', home }), /^Error: Passe network: linkedin, x, threads, facebook, instagram, tiktok, youtube\.$/);
  const custom = config({ networks: { redeteste: { enabled: true, label: 'Rede Teste' } } });
  await assert.rejects(postGuide(custom, { network: 'redeteste', home }), (e) => e.message.startsWith('[sem-rede] Não há guia de postagem para Rede Teste. Crie ')
    && e.message.endsWith(`${join(home, 'recipes', 'redeteste.md')}.`));
});
