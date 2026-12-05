// posts\history.jsonl: one line per agent run (and one per bookkeeping move), and what the limits in
// config.json allow from it: active hours, the gap between posts, the daily cap, the attempts per post.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const AGENT_STATUSES = ['posted', 'already_posted', 'rehearsed', 'failed', 'blocked'];
// After a round where no phone could be used, the next try waits this long, so a phone left locked all day
// does not start an agent every few minutes.
export const BLOCKED_PAUSE_MINUTES = 30;
// The status that counts as "a post went out" for the gap and the daily cap, by mode.
export const SUCCESS = { publish: 'posted', rehearse: 'rehearsed' };

export function readHistory(file) {
  if (!existsSync(file)) return [];
  const out = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (entry && typeof entry === 'object' && Number.isFinite(Date.parse(entry.at))) out.push(entry);
    } catch {
      // a line cut by a crash: skip it, keep the rest
    }
  }
  return out;
}

export function appendHistory(file, entry) {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
}

// The lines of this post's current stay in the queue: after the last time this file, with this text, left it.
// A post moved back from failed\ starts again with no attempts.
export function currentEntries(history, post) {
  const mine = history.filter((e) => e.key === post.key && e.file === post.name);
  let last = -1;
  mine.forEach((e, i) => { if (e.moved) last = i; });
  return mine.slice(last + 1);
}

export function postState(history, post, maxAttempts) {
  const entries = currentEntries(history, post);
  const failures = entries.filter((e) => e.status === 'failed').length;
  const done = entries.find((e) => e.status === 'posted' || e.status === 'already_posted')?.status || '';
  return {
    failures,
    done,
    gaveUp: !done && failures >= maxAttempts,
    // Never rehearse the same text twice, on any file.
    rehearsed: history.some((e) => e.status === 'rehearsed' && e.key === post.key),
  };
}

const minutesOf = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};

export function isActive(date, { from, to }) {
  const m = date.getHours() * 60 + date.getMinutes();
  const a = minutesOf(from);
  const b = minutesOf(to);
  if (a === b) return true;
  return a < b ? m >= a && m < b : m >= a || m < b;
}

// The first moment at or after `date` inside the active hours (they may cross midnight: 22:00 to 06:00).
export function nextActive(date, hours) {
  if (isActive(date, hours)) return date;
  const a = minutesOf(hours.from);
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(a / 60), a % 60);
  return start > date ? start : new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, Math.floor(a / 60), a % 60);
}

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const later = (a, b) => (b > a ? b : a);

// When the robot may post next, at or after `from`, and the limit that decided it:
// '' (now), 'hours', 'gap', 'cap' or 'blocked'.
export function nextAllowed(history, { scheduler, mode, from }) {
  const success = SUCCESS[mode] || 'posted';
  const wins = history.filter((e) => e.status === success).map((e) => new Date(e.at));
  let at = new Date(from);
  let reason = '';
  const lastWin = wins.length ? new Date(Math.max(...wins)) : null;
  if (lastWin) {
    const gap = new Date(lastWin.getTime() + scheduler.minMinutesBetweenPosts * 60000);
    if (gap > at) [at, reason] = [gap, 'gap'];
  }
  const attempts = history.filter((e) => AGENT_STATUSES.includes(e.status));
  const lastAttempt = attempts.reduce((a, e) => (!a || Date.parse(e.at) >= Date.parse(a.at) ? e : a), null);
  if (lastAttempt?.status === 'blocked') {
    const pause = new Date(Date.parse(lastAttempt.at) + BLOCKED_PAUSE_MINUTES * 60000);
    if (pause > at) [at, reason] = [pause, 'blocked'];
  }
  for (let i = 0; i < 8; i += 1) {
    const active = nextActive(at, scheduler.activeHours);
    if (active.getTime() !== at.getTime()) {
      [at, reason] = [active, reason || 'hours'];
      continue;
    }
    if (wins.filter((w) => sameDay(w, at)).length >= scheduler.maxPostsPerDay) {
      [at, reason] = [later(at, new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1)), 'cap'];
      continue;
    }
    break;
  }
  return { at, reason };
}

// The time each ready post would go out, one after the other, if the robot ran on time from now on.
export function projectSlots(history, posts, { scheduler, mode, now }) {
  const sim = [...history];
  const success = SUCCESS[mode] || 'posted';
  return posts.map((post) => {
    const { at } = nextAllowed(sim, { scheduler, mode, from: later(now, post.dueAt) });
    sim.push({ at: at.toISOString(), status: success });
    return at;
  });
}
