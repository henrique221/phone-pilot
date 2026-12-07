import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { normalizeConfig } from '../../server/lib/config.mjs';
import { appendHistory } from '../lib/history.mjs';
import { readPost } from '../lib/posts.mjs';
import { acquireLock, choosePhones, releaseLock, runRound } from '../lib/run.mjs';
import { answer, cleanup, deps, fakeRunner, makeHome, minutes, NOW, queueDir, readLines, writeFile, writePost } from './helpers.mjs';

const homes = [];
const home = (change) => {
  const h = makeHome(change);
  homes.push(h);
  return h;
};
after(() => homes.forEach(cleanup));

const historyOf = (h) => (existsSync(join(h, 'posts', 'history.jsonl')) ? readLines(join(h, 'posts', 'history.jsonl')) : []);
const inQueue = (h, name) => existsSync(join(queueDir(h), name));
const inDone = (h, name) => existsSync(join(h, 'posts', 'done', name));
const inFailed = (h, name) => existsSync(join(h, 'posts', 'failed', name));
const valueOf = (args, flag) => args[args.indexOf(flag) + 1];

describe('a round', () => {
  test('a robot that is off does nothing, unless a file is named', async () => {
    const h = home((c) => { c.posting.scheduler.enabled = false; });
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    const runner = fakeRunner(answer('posted'));
    assert.equal((await runRound({}, deps(h, runner))).status, 'off');
    assert.equal(runner.calls.length, 0);
    const r = await runRound({ file: 'a.md' }, deps(h, runner));
    assert.equal(r.status, 'posted');
    assert.equal(runner.calls.length, 1);
  });

  test('publishing: the agent gets the guide, the post and the phone; the post and its media go to done', async () => {
    const h = home();
    writeFile(join(queueDir(h), 'pic.png'), 'png');
    writeFile(join(queueDir(h), 'shared.png'), 'png');
    writePost(h, 'a.md', { network: 'linkedin', media: ['pic.png', 'shared.png'] }, 'Olá ✨\n\nLast line.', minutes(-90));
    writePost(h, 'b.md', { network: 'x', media: ['shared.png'] }, 'other', minutes(-80));
    const runner = fakeRunner(answer('posted', 'It is at the top.'));
    const d = deps(h, runner);
    const r = await runRound({}, d);
    assert.deepEqual([r.code, r.status, r.post, r.moved], [0, 'posted', 'a.md', 'done']);

    const [call] = runner.calls;
    assert.equal(call.command, 'C:\\Tools\\claude.exe');
    assert.equal(call.timeoutMs, 720000);
    assert.ok(call.input.includes('<post>\nOlá ✨\n\nLast line.\n</post>'));
    assert.ok(call.input.includes(`1. ${join(queueDir(h), 'pic.png')} (image)`));
    const system = valueOf(call.args, '--system-prompt');
    assert.match(system, /This is a real run/);
    assert.match(system, /# Guide for LinkedIn/);
    assert.match(system, /Post as "Página Teste"/);
    assert.match(system, /Phone: PHONE0001 \(pass device="PHONE0001"/);
    assert.doesNotMatch(system, /\{\{/);
    assert.deepEqual(call.mcp.mcpServers['phone-pilot'], {
      type: 'stdio', command: 'C:\\Tools\\node.exe', args: [join(h, 'server.mjs')],
      env: { PHONE_PILOT_HOME: h, PHONE_PILOT_OWNER: 'poster', PHONE_PILOT_SERIAL: 'PHONE0001' },
    });
    assert.equal('ANTHROPIC_API_KEY' in call.env, false);
    assert.equal(call.env.PHONE_PILOT_HOME, h);

    assert.ok(inDone(h, 'a.md') && inDone(h, 'pic.png') && inDone(h, 'shared.png'));
    assert.ok(!inQueue(h, 'a.md') && !inQueue(h, 'pic.png'));
    assert.ok(inQueue(h, 'shared.png'), 'b.md still uses it');
    const [entry] = historyOf(h);
    assert.deepEqual(
      [entry.file, entry.network, entry.account, entry.mode, entry.phone, entry.status, entry.detail, entry.moved],
      ['a.md', 'linkedin', 'Página Teste', 'publish', 'Principal', 'posted', 'It is at the top.', 'done'],
    );
    assert.equal(entry.key, readPost(join(h, 'posts', 'done', 'a.md')).key);
    assert.match(readFileSync(join(h, 'logs', 'poster.log'), 'utf8'), /posted: a\.md no LinkedIn pelo Principal/);
  });

  test('a post that fails maxAttempts times goes to failed, with its media', async () => {
    const h = home();
    writeFile(join(queueDir(h), 'v.png'), 'png');
    writePost(h, 'a.md', { network: 'x', media: ['v.png'] }, 'hi');
    const runner = fakeRunner(answer('failed', 'The composer did not open.'));
    for (const [i, t] of [0, 10, 20].entries()) {
      const r = await runRound({}, { ...deps(h, runner), now: () => minutes(t) });
      assert.equal(r.status, 'failed');
      assert.equal(inQueue(h, 'a.md'), i < 2, `after attempt ${i + 1}`);
    }
    assert.ok(inFailed(h, 'a.md') && inFailed(h, 'v.png'));
    assert.deepEqual(historyOf(h).map((e) => e.moved || ''), ['', '', 'failed']);
    // Moved back by hand, it gets its attempts again. The copies are dated on the test's clock: a post is only
    // due once it is queued, and a real mtime falls after NOW.
    writeFile(join(queueDir(h), 'a.md'), readFileSync(join(h, 'posts', 'failed', 'a.md')), minutes(25));
    writeFile(join(queueDir(h), 'v.png'), 'png', minutes(25));
    const again = await runRound({}, { ...deps(h, fakeRunner(answer('failed'))), now: () => minutes(30) });
    assert.equal(again.status, 'failed');
    assert.ok(inQueue(h, 'a.md'));
  });

  test('a rehearsal keeps the post in the queue, and the same text is never rehearsed twice', async () => {
    const h = home((c) => { c.posting.scheduler.mode = 'rehearse'; });
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    const runner = fakeRunner(answer('rehearsed', 'Discarded.'));
    const first = await runRound({}, deps(h, runner));
    assert.equal(first.status, 'rehearsed');
    assert.match(valueOf(runner.calls[0].args, '--system-prompt'), /This is a rehearsal/);
    assert.match(valueOf(runner.calls[0].args, '--system-prompt'), /do NOT tap the final button/);
    assert.ok(inQueue(h, 'a.md'));

    const d = { ...deps(h, runner), now: () => minutes(120) };
    assert.equal((await runRound({}, d)).status, 'idle');
    assert.equal(runner.calls.length, 1);
    assert.ok(d.printed.some((l) => /foram ensaiados/.test(l)));

    // A copy under another name is the same text: still not rehearsed again.
    writePost(h, 'copy.md', { network: 'x' }, 'hi');
    assert.equal((await runRound({}, { ...deps(h, runner), now: () => minutes(240) })).status, 'idle');

    // In publish mode it goes out.
    const pub = await runRound({ mode: 'publish' }, { ...deps(h, fakeRunner(answer('posted'))), now: () => minutes(300) });
    assert.equal(pub.status, 'posted');
  });

  test('an agent that rehearses in publish mode has failed', async () => {
    const h = home();
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    const r = await runRound({}, deps(h, fakeRunner(answer('rehearsed'))));
    assert.equal(r.status, 'failed');
    assert.match(historyOf(h)[0].detail, /rehearsed instead of publishing/);
  });

  test('a blocked phone hands the post to the fallback phones, in order', async () => {
    const h = home((c) => { c.posting.fallbackPhones = ['Reserva', 'Principal', 'ZZ-SERIAL-9']; });
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    const runner = fakeRunner(answer('blocked', 'Locked.'), answer('posted', 'Done.'));
    const r = await runRound({}, deps(h, runner));
    assert.deepEqual([r.status, r.phone], ['posted', 'Reserva']);
    assert.deepEqual(runner.calls.map((c) => c.mcp.mcpServers['phone-pilot'].env.PHONE_PILOT_SERIAL), ['PHONE0001', 'PHONE0002']);
    assert.match(valueOf(runner.calls[1].args, '--system-prompt'), /device="PHONE0002"/);
    assert.deepEqual(historyOf(h).map((e) => [e.phone, e.status]), [['Principal', 'blocked'], ['Reserva', 'posted']]);
  });

  test('when no phone can post, the post waits and no attempt is counted', async () => {
    const h = home((c) => { c.posting.fallbackPhones = ['Reserva']; });
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    const runner = fakeRunner(answer('blocked', 'Missing.'));
    const r = await runRound({}, deps(h, runner));
    assert.deepEqual([r.code, r.status], [1, 'blocked']);
    assert.equal(runner.calls.length, 2);
    assert.ok(inQueue(h, 'a.md'));
    const d = { ...deps(h, runner), now: () => minutes(10) };
    assert.equal((await runRound({}, d)).status, 'wait');
    assert.ok(d.printed.some((l) => /Nova tentativa a partir de/.test(l)));
    assert.equal((await runRound({}, { ...deps(h, fakeRunner(answer('posted'))), now: () => minutes(31) })).status, 'posted');
  });

  test('a usage limit stops the round without trying the other phones', async () => {
    const h = home((c) => { c.posting.fallbackPhones = ['Reserva']; });
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    const limit = { code: 1, stdout: JSON.stringify({ subtype: 'success', is_error: true, result: 'Claude AI usage limit reached' }) };
    const runner = fakeRunner(limit);
    const r = await runRound({}, deps(h, runner));
    assert.equal(r.status, 'blocked');
    assert.equal(runner.calls.length, 1);
  });

  test('a missing login costs no attempt and writes no history', async () => {
    const h = home();
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    const login = { code: 1, stdout: JSON.stringify({ subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }) };
    const r = await runRound({}, deps(h, fakeRunner(login)));
    assert.deepEqual([r.code, r.status], [1, 'setup']);
    assert.deepEqual(historyOf(h), []);
    assert.match(readFileSync(join(h, 'logs', 'poster.log'), 'utf8'), /não está logado/);
    const none = await runRound({}, { ...deps(h, fakeRunner(answer('posted'))), findClaude: () => '' });
    assert.equal(none.status, 'setup');
  });

  test('a timeout is a failed attempt', async () => {
    const h = home();
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    const r = await runRound({}, deps(h, fakeRunner({ code: null, stdout: '', stderr: '', timedOut: true })));
    assert.equal(r.status, 'failed');
    assert.match(historyOf(h)[0].detail, /more than 720 s/);
  });
});

describe('which post, and when', () => {
  test('the oldest due post first; invalid and future posts wait', async () => {
    const h = home();
    writePost(h, 'future.md', { network: 'x', when: '2026-12-05 11:00' }, 'later', minutes(-300));
    writePost(h, 'broken.md', { network: 'myspace' }, 'nope', minutes(-200));
    writePost(h, 'second.md', { network: 'x' }, 'second', minutes(-50));
    writePost(h, 'first.md', { network: 'x', when: '2026-12-05 08:00' }, 'first', minutes(-10));
    const runner = fakeRunner(answer('posted'));
    const d = deps(h, runner);
    assert.equal((await runRound({}, d)).post, 'first.md');
    assert.ok(d.printed.some((l) => /broken\.md não sai: rede desconhecida/.test(l)));
    const next = await runRound({}, { ...deps(h, runner), now: () => minutes(60) });
    assert.equal(next.post, 'second.md');
    assert.ok(inQueue(h, 'future.md') && inQueue(h, 'broken.md'));
  });

  test('the gap, the daily cap and the active hours hold the queue', async () => {
    const h = home((c) => { c.posting.scheduler.maxPostsPerDay = 2; });
    writePost(h, 'a.md', { network: 'x' }, 'a');
    const runner = fakeRunner(answer('posted'));
    const history = join(h, 'posts', 'history.jsonl');
    appendHistory(history, { at: minutes(-30).toISOString(), file: 'z.md', key: 'z', status: 'posted' });
    assert.equal((await runRound({}, deps(h, runner))).status, 'wait');
    appendHistory(history, { at: minutes(-200).toISOString(), file: 'y.md', key: 'y', status: 'posted' });
    const capped = { ...deps(h, runner), now: () => minutes(60) };
    const r = await runRound({}, capped);
    assert.equal(r.status, 'wait');
    assert.equal(r.next.getTime(), new Date(2026, 11, 6, 9, 0).getTime());
    assert.ok(capped.printed.some((l) => /limite do dia/.test(l)));
    const late = { ...deps(h, runner), now: () => new Date(2026, 11, 6, 23, 0) };
    assert.equal((await runRound({}, late)).status, 'wait');
    assert.ok(late.printed.some((l) => /Fora do horário/.test(l)));
    assert.equal(runner.calls.length, 0);
  });

  test('--file runs that post now, past the limits, and refuses an invalid one', async () => {
    const h = home();
    appendHistory(join(h, 'posts', 'history.jsonl'), { at: minutes(-5).toISOString(), file: 'z.md', key: 'z', status: 'posted' });
    writePost(h, 'a.md', { network: 'x', when: '2026-12-31 09:00' }, 'a');
    writePost(h, 'bad.md', { network: 'x' }, '');
    const outside = writeFile(join(h, 'drafts', 'c.md'), '---\nnetwork: x\n---\nfrom elsewhere');
    const runner = fakeRunner(answer('posted'));
    assert.equal((await runRound({ file: join(queueDir(h), 'a.md') }, deps(h, runner))).status, 'posted');
    assert.ok(inDone(h, 'a.md'));
    const bad = await runRound({ file: 'bad.md' }, deps(h, runner));
    assert.deepEqual([bad.code, bad.status], [1, 'invalid']);
    assert.equal((await runRound({ file: outside }, deps(h, runner))).status, 'posted');
    assert.ok(existsSync(outside), 'a post outside the queue is left where it is');
    assert.equal((await runRound({ file: 'nope.md' }, deps(h, runner))).status, 'missing');
    assert.equal(runner.calls.length, 2);
  });

  test('a post that went out but could not be moved leaves the queue on the next round, without an agent', async () => {
    const h = home();
    const file = writePost(h, 'a.md', { network: 'x' }, 'hi');
    const { key } = readPost(file);
    appendHistory(join(h, 'posts', 'history.jsonl'), { at: minutes(-90).toISOString(), file: 'a.md', key, status: 'posted' });
    const runner = fakeRunner(answer('posted'));
    const r = await runRound({}, deps(h, runner));
    assert.equal(r.status, 'idle');
    assert.equal(runner.calls.length, 0);
    assert.ok(inDone(h, 'a.md'));
    assert.deepEqual(historyOf(h).map((e) => [e.status, e.moved || '']), [['posted', ''], ['moved', 'done']]);
  });
});

describe('dry run and lock', () => {
  test('--dry prints the command and the prompt, and touches nothing', async () => {
    const h = home();
    writePost(h, 'a.md', { network: 'linkedin' }, 'hi');
    const runner = fakeRunner(answer('posted'));
    const d = deps(h, runner);
    const r = await runRound({ dry: true }, d);
    assert.equal(r.status, 'dry');
    assert.equal(runner.calls.length, 0);
    const printed = d.printed.join('\n');
    assert.match(printed, /C:\\Tools\\claude\.exe --print --output-format json --json-schema/);
    assert.match(printed, /--tools "" --restricted --strict-mcp-config --mcp-config <mcp\.json> --allowedTools mcp__phone-pilot/);
    assert.match(printed, /--system-prompt "<prompt de sistema abaixo>" --model sonnet --effort medium/);
    assert.match(printed, /# Guide for LinkedIn/);
    assert.match(printed, /<post>\nhi\n<\/post>/);
    assert.ok(inQueue(h, 'a.md'));
    assert.deepEqual(historyOf(h), []);
    assert.equal(existsSync(join(h, 'state', 'poster.lock')), false);
  });

  test('a live lock stops the round; a stale one is taken over and released after', async () => {
    const h = home();
    writePost(h, 'a.md', { network: 'x' }, 'hi');
    const lock = join(h, 'state', 'poster.lock');
    writeFile(lock, JSON.stringify({ pid: 4242, at: NOW.getTime() - 60000 }));
    const runner = fakeRunner(answer('posted'));
    const busy = await runRound({}, { ...deps(h, runner), pidAlive: (pid) => pid === 4242 });
    assert.equal(busy.status, 'locked');
    assert.equal(runner.calls.length, 0);
    const r = await runRound({}, { ...deps(h, runner), pidAlive: () => false });
    assert.equal(r.status, 'posted');
    assert.equal(existsSync(lock), false);
  });

  test('a lock older than the timeout is stale even if its process number is alive', () => {
    const h = home();
    const file = join(h, 'state', 'poster.lock');
    const first = acquireLock(file, { staleMs: 1000, now: 0, pid: 1 });
    assert.equal(first.ok, true);
    assert.equal(acquireLock(file, { staleMs: 1000, now: 500, pid: 2, pidAlive: () => true }).ok, false);
    const later = acquireLock(file, { staleMs: 1000, now: 5000, pid: 3, pidAlive: () => true });
    assert.equal(later.ok, true);
    releaseLock(file, first.lock);
    assert.equal(existsSync(file), true, 'only the owner releases it');
    releaseLock(file, later.lock);
    assert.equal(existsSync(file), false);
  });
});

describe('phones', () => {
  test('posting.phone, or the default phone, then the fallbacks, without repeats', () => {
    const config = normalizeConfig({
      phones: [{ serial: 'S1', name: 'Pixel', default: true }, { serial: 'S2', name: 'Moto de testes' }],
      posting: { fallbackPhones: ['moto', 'Pixel', 'Nokia 3310'] },
    });
    assert.deepEqual(choosePhones(config).map((p) => [p.serial, p.name, Boolean(p.problem)]), [
      ['S1', 'Pixel', false], ['S2', 'Moto de testes', false], ['', 'Nokia 3310', true],
    ]);
    assert.deepEqual(choosePhones(normalizeConfig({})).map((p) => p.serial), ['']);
  });
});
