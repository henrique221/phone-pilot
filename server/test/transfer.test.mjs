import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { COPY_PREFIX, copyThroughPc, pullInto, sweepCopies } from '../lib/transfer.mjs';

const windows = { skip: process.platform !== 'win32' };
const scratch = () => mkdtempSync(join(tmpdir(), 'phone-pilot-teste-'));
const clean = (dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
const photo = (id, name) => ({ id, name, kind: 'image', size: 10, path: `/storage/emulated/0/DCIM/Camera/${name}` });
const copies = (root) => readdirSync(root).filter((n) => n.startsWith(COPY_PREFIX));

// A PowerShell that holds a file the way adb pull holds its target: open, and nobody may delete it.
// Node cannot open a file that way. Its script and "ready" mark live in aside, away from the folder under test.
function holdFile(aside, file) {
  const script = join(aside, 'segura.ps1');
  const ready = join(aside, `pronto-${Date.now()}`);
  writeFileSync(script, [
    'param($File, $Ready)',
    "$s = [IO.File]::Open($File, 'OpenOrCreate', 'ReadWrite', 'None')",
    '$s.WriteByte(1); $s.Flush()',
    'Set-Content -LiteralPath $Ready -Value ok',
    'Start-Sleep -Seconds 60',
  ].join('\r\n'));
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, file, ready], { windowsHide: true, stdio: 'ignore' });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  return {
    async held() {
      for (let i = 0; i < 100 && !existsSync(ready); i += 1) await sleep(100);
      if (!existsSync(ready)) throw new Error('PowerShell did not hold the file in 10 s');
    },
    async release() {
      child.kill();
      await exited;
    },
  };
}

test('pullInto names each file after the phone, adding (2) to a name already taken', async () => {
  const dir = scratch();
  try {
    writeFileSync(join(dir, 'a.jpg'), 'old');
    const pull = async (item, local) => writeFileSync(local, `bytes of ${item.id}`);
    const pulled = await pullInto(pull, [photo(1, 'a.jpg'), photo(2, 'b:c.jpg')], dir);
    assert.deepEqual(pulled.map((p) => p.local), [join(dir, 'a (2).jpg'), join(dir, 'b_c.jpg')]);
    assert.equal(readFileSync(join(dir, 'a (2).jpg'), 'utf8'), 'bytes of 1');
    assert.equal(readFileSync(join(dir, 'a.jpg'), 'utf8'), 'old');
  } finally {
    clean(dir);
  }
});

test('pullInto deletes the partial file of a pull that failed', async () => {
  const dir = scratch();
  try {
    const pull = async (item, local) => {
      writeFileSync(local, 'part');
      throw new Error('adb pull failed: cut');
    };
    await assert.rejects(pullInto(pull, [photo(1, 'a.jpg')], dir), /^Error: adb pull failed: cut$/);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    clean(dir);
  }
});

test('pullInto keeps the pull error, and says where the partial file stayed, when it cannot be deleted', windows, async () => {
  const dir = scratch();
  const aside = scratch();
  let hold;
  try {
    const pull = async (item, local) => {
      hold = holdFile(aside, local);
      await hold.held();
      throw new Error('adb pull failed: cut');
    };
    await assert.rejects(pullInto(pull, [photo(1, 'a.jpg')], dir), (e) => {
      assert.match(e.message, /^adb pull failed: cut/);
      assert.ok(e.message.includes(join(dir, 'a.jpg')), e.message);
      return true;
    });
  } finally {
    await hold?.release();
    clean(dir);
    clean(aside);
  }
});

test('copyThroughPc pulls, claims the target again, clears, pushes, then deletes its temp folder', async () => {
  const root = scratch();
  try {
    const calls = [];
    const result = await copyThroughPc({
      items: [photo(1, 'a.jpg'), photo(2, 'b.jpg')],
      tmpRoot: root,
      pull: async (item, local) => { calls.push(`pull ${item.name}`); writeFileSync(local, 'x'); },
      claim: () => calls.push('claim'),
      clear: async () => calls.push('clear'),
      push: async (pulled) => { calls.push(`push ${pulled.length}`); assert.ok(pulled.every((p) => existsSync(p.local))); return 'ok'; },
    });
    assert.equal(result, 'ok');
    assert.deepEqual(calls, ['pull a.jpg', 'pull b.jpg', 'claim', 'clear', 'push 2']);
    assert.deepEqual(copies(root), []);
  } finally {
    clean(root);
  }
});

test('copyThroughPc touches nothing on the target when another session took it during the pull', async () => {
  const root = scratch();
  try {
    const calls = [];
    await assert.rejects(copyThroughPc({
      items: [photo(1, 'a.jpg')],
      tmpRoot: root,
      pull: async (item, local) => writeFileSync(local, 'x'),
      claim: () => { throw new Error('[outra-sessao] Outra sessão mexeu no Galaxy A55 há 3 s.'); },
      clear: async () => calls.push('clear'),
      push: async () => calls.push('push'),
    }), /^Error: \[outra-sessao\]/);
    assert.deepEqual(calls, []);
    assert.deepEqual(copies(root), []);
  } finally {
    clean(root);
  }
});

test('copyThroughPc keeps the pull error when its temp folder cannot be deleted', windows, async () => {
  const root = scratch();
  const aside = scratch();
  let hold;
  try {
    const pull = async (item, local) => {
      hold = holdFile(aside, join(local, '..', 'outro.bin'));
      await hold.held();
      throw new Error('adb pull failed: cut');
    };
    await assert.rejects(copyThroughPc({
      items: [photo(1, 'a.jpg')], tmpRoot: root, pull, claim: () => {}, clear: null, push: async () => 'ok',
    }), /^Error: adb pull failed: cut$/);
  } finally {
    await hold?.release();
    clean(root);
    clean(aside);
  }
});

test('sweepCopies deletes temp folders of copies a day old or more, and nothing else', () => {
  const root = scratch();
  try {
    const now = Date.now();
    const old = (now - 25 * 3600 * 1000) / 1000;
    for (const name of [`${COPY_PREFIX}velha`, `${COPY_PREFIX}nova`, 'outra-coisa-velha']) {
      mkdirSync(join(root, name));
      writeFileSync(join(root, name, 'f.jpg'), 'x');
    }
    utimesSync(join(root, `${COPY_PREFIX}velha`), old, old);
    utimesSync(join(root, 'outra-coisa-velha'), old, old);
    sweepCopies(root, now);
    assert.deepEqual(readdirSync(root).sort(), [`${COPY_PREFIX}nova`, 'outra-coisa-velha'].sort());
  } finally {
    clean(root);
  }
});
