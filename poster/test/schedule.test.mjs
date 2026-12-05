import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { appendHistory, BLOCKED_PAUSE_MINUTES, isActive, nextActive, nextAllowed, postState, projectSlots, readHistory } from '../lib/history.mjs';
import { baseConfig, cleanup, makeHome, minutes, NOW } from './helpers.mjs';

const scheduler = (change = {}) => ({ ...baseConfig().posting.scheduler, ...change });
const at = (d) => d.toISOString();
const local = (h, m = 0, day = 5) => new Date(2026, 11, day, h, m);

describe('active hours', () => {
  test('a daytime window', () => {
    const hours = { from: '09:00', to: '22:00' };
    assert.equal(isActive(local(9, 0), hours), true);
    assert.equal(isActive(local(21, 59), hours), true);
    assert.equal(isActive(local(22, 0), hours), false);
    assert.equal(isActive(local(8, 59), hours), false);
    assert.equal(nextActive(local(7, 30), hours).getTime(), local(9, 0).getTime());
    assert.equal(nextActive(local(23, 0), hours).getTime(), local(9, 0, 6).getTime());
    assert.equal(nextActive(local(12, 0), hours).getTime(), local(12, 0).getTime());
  });

  test('a window across midnight, and one that never closes', () => {
    const night = { from: '22:00', to: '06:00' };
    assert.equal(isActive(local(23, 0), night), true);
    assert.equal(isActive(local(5, 59), night), true);
    assert.equal(isActive(local(12, 0), night), false);
    assert.equal(nextActive(local(12, 0), night).getTime(), local(22, 0).getTime());
    assert.equal(isActive(local(3, 0), { from: '00:00', to: '00:00' }), true);
  });
});

describe('limits', () => {
  test('nothing in the history: now', () => {
    assert.deepEqual(nextAllowed([], { scheduler: scheduler(), mode: 'publish', from: NOW }), { at: NOW, reason: '' });
  });

  test('the gap after the last post', () => {
    const history = [{ at: at(minutes(-20)), status: 'posted' }];
    const next = nextAllowed(history, { scheduler: scheduler(), mode: 'publish', from: NOW });
    assert.deepEqual([next.at.getTime(), next.reason], [minutes(40).getTime(), 'gap']);
  });

  test('a rehearsal paces rehearsals, a real post paces posts', () => {
    const history = [{ at: at(minutes(-20)), status: 'rehearsed' }];
    assert.equal(nextAllowed(history, { scheduler: scheduler(), mode: 'publish', from: NOW }).reason, '');
    assert.equal(nextAllowed(history, { scheduler: scheduler(), mode: 'rehearse', from: NOW }).reason, 'gap');
  });

  test('the daily cap moves to the next day\'s first hour', () => {
    const history = [1, 2, 3].map((h) => ({ at: at(local(h + 5)), status: 'posted' }));
    const next = nextAllowed(history, { scheduler: scheduler({ maxPostsPerDay: 3, minMinutesBetweenPosts: 0 }), mode: 'publish', from: NOW });
    assert.deepEqual([next.at.getTime(), next.reason], [local(9, 0, 6).getTime(), 'cap']);
  });

  test('outside the active hours', () => {
    const next = nextAllowed([], { scheduler: scheduler(), mode: 'publish', from: local(23, 30) });
    assert.deepEqual([next.at.getTime(), next.reason], [local(9, 0, 6).getTime(), 'hours']);
  });

  test('a round where no phone could post waits a while', () => {
    const history = [{ at: at(minutes(-10)), status: 'blocked' }];
    const next = nextAllowed(history, { scheduler: scheduler(), mode: 'publish', from: NOW });
    assert.deepEqual([next.at.getTime(), next.reason], [minutes(BLOCKED_PAUSE_MINUTES - 10).getTime(), 'blocked']);
    const later = [...history, { at: at(minutes(-5)), status: 'failed' }];
    assert.equal(nextAllowed(later, { scheduler: scheduler(), mode: 'publish', from: NOW }).reason, '');
  });

  test('ready posts are spread by the gap and the cap', () => {
    const posts = [{ dueAt: minutes(-60) }, { dueAt: minutes(-30) }, { dueAt: minutes(-10) }];
    const slots = projectSlots([], posts, { scheduler: scheduler({ maxPostsPerDay: 2 }), mode: 'publish', now: NOW });
    assert.deepEqual(slots.map((d) => d.getTime()), [NOW.getTime(), minutes(60).getTime(), local(9, 0, 6).getTime()]);
  });
});

describe('a post\'s history', () => {
  const post = { name: 'a.md', key: 'k1' };

  test('failures count only since the file last left the queue', () => {
    const history = [
      { at: at(minutes(-300)), file: 'a.md', key: 'k1', status: 'failed' },
      { at: at(minutes(-290)), file: 'a.md', key: 'k1', status: 'failed', moved: 'failed' },
      { at: at(minutes(-30)), file: 'a.md', key: 'k1', status: 'failed' },
      { at: at(minutes(-20)), file: 'a.md', key: 'k1', status: 'blocked' },
      { at: at(minutes(-10)), file: 'other.md', key: 'k1', status: 'failed' },
      { at: at(minutes(-5)), file: 'a.md', key: 'k2', status: 'failed' },
    ];
    assert.deepEqual(postState(history, post, 3), { failures: 1, done: '', gaveUp: false, rehearsed: false });
    const third = [...history, { at: at(minutes(-2)), file: 'a.md', key: 'k1', status: 'failed' }, { at: at(minutes(-1)), file: 'a.md', key: 'k1', status: 'failed' }];
    assert.equal(postState(third, post, 3).gaveUp, true);
  });

  test('a post that went out but was not moved is done', () => {
    const history = [{ at: at(minutes(-1)), file: 'a.md', key: 'k1', status: 'already_posted' }];
    assert.equal(postState(history, post, 3).done, 'already_posted');
  });

  test('a rehearsal of the same text counts for any file', () => {
    const history = [{ at: at(minutes(-1)), file: 'old-name.md', key: 'k1', status: 'rehearsed' }];
    assert.equal(postState(history, post, 3).rehearsed, true);
    assert.equal(postState(history, { name: 'a.md', key: 'k9' }, 3).rehearsed, false);
  });
});

describe('history.jsonl', () => {
  const homes = [];
  after(() => homes.forEach(cleanup));

  test('one JSON line per entry, LF only; a broken line is skipped', () => {
    const home = makeHome();
    homes.push(home);
    const file = join(home, 'posts', 'history.jsonl');
    appendHistory(file, { at: at(NOW), file: 'a.md', status: 'posted', detail: 'Olá ✨' });
    writeFileSync(file, `${readFileSync(file, 'utf8')}{"at": "2026-12-05T10:00\n`, { flag: 'w' });
    appendHistory(file, { at: at(NOW), file: 'b.md', status: 'failed' });
    const raw = readFileSync(file);
    assert.equal(raw.includes(Buffer.from('\r\n')), false);
    assert.deepEqual(readHistory(file).map((e) => [e.file, e.detail]), [['a.md', 'Olá ✨'], ['b.md', undefined]]);
    assert.deepEqual(readHistory(join(home, 'nope.jsonl')), []);
  });
});
