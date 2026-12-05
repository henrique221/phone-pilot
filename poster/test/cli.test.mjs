import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../server/lib/config.mjs';
import { main, USAGE } from '../lib/cli.mjs';
import { appendHistory } from '../lib/history.mjs';
import { readPost, validatePost } from '../lib/posts.mjs';
import { answer, cleanup, deps, fakeRunner, makeHome, minutes, queueDir, writePost } from './helpers.mjs';

const POSTER = resolve(fileURLToPath(import.meta.url), '..', '..', 'poster.mjs');
const homes = [];
const home = (change) => {
  const h = makeHome(change);
  homes.push(h);
  return h;
};
after(() => homes.forEach(cleanup));

const run = async (argv, d) => {
  const code = await main(argv, d);
  return { code, text: d.printed.join('\n') };
};

describe('status', () => {
  test('the robot, the limits, the queue with its times and the last results', async () => {
    const h = home((c) => { c.posting.fallbackPhones = ['Reserva']; });
    const a = writePost(h, 'a.md', { network: 'x' }, 'first');
    writePost(h, 'b.md', { network: 'x', when: '2026-12-05 15:00' }, 'second');
    writePost(h, 'bad.md', { network: 'myspace' }, 'nope');
    const history = join(h, 'posts', 'history.jsonl');
    appendHistory(history, { at: minutes(-40).toISOString(), file: 'a.md', key: readPost(a).key, network: 'x', phone: 'Principal', status: 'failed', detail: 'The composer did not open.' });
    appendHistory(history, { at: minutes(-30).toISOString(), file: 'z.md', key: 'z', network: 'linkedin', phone: 'Principal', status: 'posted', detail: 'At the top.', moved: 'done' });
    const runner = fakeRunner();
    const { code, text } = await run(['status'], deps(h, runner));
    assert.equal(code, 0);
    assert.match(text, /^Robô: ligado, modo publicar \(publish\)\. Configuração: .*config\.json$/m);
    assert.match(text, /Horário 09:00 às 22:00, uma rodada a cada 10 min\. Intervalo mínimo 60 min, até 5 por dia, 3 tentativas por post\./);
    assert.match(text, /Celular: Principal; reservas: Reserva\./);
    assert.match(text, /Hoje: 1 de 5\. Próximo horário livre: 05\/12 10:30\./);
    assert.match(text, /Fila \(3\): /);
    assert.match(text, /sem hora +X +a\.md +sai a partir de 05\/12 10:30 \(1 de 3 tentativas falharam\)/);
    assert.match(text, /05\/12 15:00 +X +b\.md +sai a partir de 05\/12 15:00$/m);
    assert.match(text, /bad\.md +não sai: rede desconhecida: "myspace"/);
    assert.match(text, /05\/12 09:20 +failed +X +a\.md +Principal +The composer did not open\./);
    assert.match(text, /05\/12 09:30 +posted +LinkedIn +z\.md +Principal +-> done +At the top\./);
    assert.equal(runner.calls.length, 0);
  });

  test('an empty queue, a robot that is off, and a broken config.json', async () => {
    const h = home((c) => { c.posting.scheduler.enabled = false; });
    let { text } = await run(['status'], deps(h, fakeRunner()));
    assert.match(text, /Robô: desligado/);
    assert.match(text, /Fila \(0\)[^\n]*\n {2}vazia/);
    assert.match(text, /Últimos resultados:\n {2}nenhum ainda/);
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    ({ text } = await run(['status'], deps(h, fakeRunner())));
    assert.match(text, /a\.md +pronto; o robô está desligado/);
    appendFileSync(join(h, 'config.json'), '}');
    ({ text } = await run(['status'], deps(h, fakeRunner())));
    assert.match(text, /^ATENÇÃO: config\.json inválido/);
  });
});

describe('new', () => {
  test('a template post in the queue that waits for its text', async () => {
    const h = home();
    const { code, text } = await run(['new', '--network', 'LinkedIn', '--when', '2026-12-06 09:30', '--account', 'Página Teste'], deps(h, fakeRunner()));
    assert.equal(code, 0);
    const file = join(queueDir(h), '20261205-100000-linkedin.md');
    assert.ok(text.includes(`Post modelo criado: ${file}`));
    const { config } = loadConfig({ BORGES_ANDROID_HOME: h });
    let post = readPost(file);
    assert.deepEqual([post.network, post.account, post.when.getTime(), post.text], ['linkedin', 'Página Teste', new Date(2026, 11, 6, 9, 30).getTime(), '']);
    assert.deepEqual(post.problems, []);
    assert.deepEqual(validatePost(post, config, h), ['o post não tem texto']);
    appendFileSync(file, 'Olá, mundo.\n');
    post = readPost(file);
    assert.equal(post.text, 'Olá, mundo.');
    assert.deepEqual(validatePost(post, config, h), []);
    await run(['new', '--network', 'linkedin'], deps(h, fakeRunner()));
    assert.ok(existsSync(join(queueDir(h), '20261205-100000-linkedin-2.md')));
  });

  test('a network that is off gets a warning; wrong input gets exit code 2 and no file', async () => {
    const h = home();
    let r = await run(['new', '--network', 'facebook'], deps(h, fakeRunner()));
    assert.equal(r.code, 0);
    assert.match(r.text, /Atenção: Facebook está desligada no config\.json\./);
    r = await run(['new', '--network', 'myspace'], deps(h, fakeRunner()));
    assert.deepEqual([r.code, /Rede desconhecida: "myspace"/.test(r.text)], [2, true]);
    r = await run(['new', '--network', 'x', '--when', 'amanhã'], deps(h, fakeRunner()));
    assert.deepEqual([r.code, /when inválido/.test(r.text)], [2, true]);
    r = await run(['new'], deps(h, fakeRunner()));
    assert.deepEqual([r.code, /Passe --network/.test(r.text)], [2, true]);
    const files = readdirSync(queueDir(h));
    assert.equal(files.length, 1);
    assert.match(files[0], /-facebook\.md$/);
  });
});

describe('the command line', () => {
  test('usage, unknown commands and options', async () => {
    const h = home();
    let r = await run([], deps(h, fakeRunner()));
    assert.deepEqual([r.code, r.text], [2, USAGE]);
    r = await run(['--help'], deps(h, fakeRunner()));
    assert.equal(r.code, 0);
    r = await run(['launch'], deps(h, fakeRunner()));
    assert.deepEqual([r.code, /Comando desconhecido: launch/.test(r.text)], [2, true]);
    r = await run(['run', '--bogus'], deps(h, fakeRunner()));
    assert.deepEqual([r.code, r.text.includes(USAGE)], [2, true]);
    r = await run(['run', '--rehearse', '--publish'], deps(h, fakeRunner()));
    assert.equal(r.code, 2);
  });

  test('run --home, --rehearse, --effort and --claude reach the round', async () => {
    const h = home();
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    const elsewhere = { env: { BORGES_ANDROID_HOME: join(h, 'not-this-one') } };
    let r = await run(['run', '--home', h, '--dry', '--rehearse', '--effort', 'none'], deps(h, fakeRunner(), elsewhere));
    assert.equal(r.code, 0);
    assert.match(r.text, /Ensaio a seco \(--dry\): a\.md no X, modo ensaio, pelo Principal\./);
    assert.doesNotMatch(r.text, /--effort/);
    assert.match(r.text, /This is a rehearsal/);
    const claude = resolve('C:\\Ferramentas\\claude.exe');
    r = await run(['run', '--home', h, '--dry', '--effort', 'high', '--claude', claude], deps(h, fakeRunner(), elsewhere));
    assert.ok(r.text.includes(`\n${claude} --print `));
    assert.match(r.text, /--model sonnet --effort high/);
    const runner = fakeRunner(answer('posted'));
    r = await run(['run', '--home', h], deps(h, runner, elsewhere));
    assert.deepEqual([r.code, runner.calls.length], [0, 1]);
    assert.equal(existsSync(join(h, 'not-this-one')), false);
  });

  test('poster.mjs runs on this Node and passes the exit code on', () => {
    const h = home();
    const env = { ...process.env, BORGES_ANDROID_HOME: join(h, 'not-this-one'), BORGES_ANDROID_CONFIG: '' };
    const ok = spawnSync(process.execPath, [POSTER, 'status', '--home', h], { env, encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /Robô: ligado/);
    assert.equal(spawnSync(process.execPath, [POSTER], { env, encoding: 'utf8' }).status, 2);
  });
});
