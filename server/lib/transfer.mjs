// Moving phone files through the PC: pull_media's copy into a folder, and copy_media's trip from one phone to the
// other through a temp folder.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { uniqueName, windowsSafe } from './media.mjs';

export const COPY_PREFIX = 'borges-android-copia-';
const DAY_MS = 24 * 3600 * 1000;

// Deletes a file or folder, retrying for about 3 s while something still holds it; false when it stays.
export function removeQuietly(path) {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    return true;
  } catch {
    return false;
  }
}

// Copies phone files into a PC folder under names not taken there; pull(item, local) copies one.
export async function pullInto(pull, items, dir) {
  mkdirSync(dir, { recursive: true });
  const taken = new Set(readdirSync(dir));
  const pulled = [];
  for (const item of items) {
    const name = uniqueName(windowsSafe(item.name), taken);
    taken.add(name);
    const local = join(dir, name);
    try {
      await pull(item, local);
    } catch (e) {
      if (!removeQuietly(local)) e.message += ` (o arquivo incompleto ficou em ${local})`;
      throw e;
    }
    pulled.push({ item, local });
  }
  return pulled;
}

// copy_media through a temp folder on the PC, deleted at the end. The pull can take minutes, so claim() runs again
// before the target's album is touched: another session may have taken that phone meanwhile.
export async function copyThroughPc({ items, tmpRoot, pull, claim, clear, push }) {
  sweepCopies(tmpRoot);
  const tmp = mkdtempSync(join(tmpRoot, COPY_PREFIX));
  try {
    const pulled = await pullInto(pull, items, tmp);
    claim();
    if (clear) await clear();
    return await push(pulled);
  } finally {
    removeQuietly(tmp);
  }
}

// Temp folders a copy left behind when its server died midway, a day old or more.
export function sweepCopies(root, now = Date.now()) {
  let names;
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names.filter((n) => n.startsWith(COPY_PREFIX))) {
    const path = join(root, name);
    try {
      if (now - statSync(path).mtimeMs >= DAY_MS) removeQuietly(path);
    } catch {
      /* gone meanwhile */
    }
  }
}
