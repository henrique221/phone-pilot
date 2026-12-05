import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { findProgram, run } from '../lib/adb.mjs';

test('run returns the exit code and what the program printed', async () => {
  const r = await run(process.execPath, ['-e', 'process.stdout.write("oi"); process.stderr.write("e"); process.exit(3)']);
  assert.deepEqual(r, { code: 3, stdout: 'oi', stderr: 'e' });
});

test('run says which program is missing', async () => {
  const missing = join(tmpdir(), 'borges-android-sem-programa', 'adb.exe');
  await assert.rejects(run(missing, ['devices']), (e) => e.message === `${missing} não encontrado`);
});

// adb pull holds its target open, without letting anyone delete it, until it ends. A pull that timed out must leave
// a partial file that can be deleted at once. PowerShell stands in for adb: Node cannot open a file that way.
test('run settles a timeout only once the program let go of its files', { skip: process.platform !== 'win32' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'borges-android-run-'));
  const file = join(dir, 'parcial.mp4');
  const ready = join(dir, 'pronto');
  const script = join(dir, 'segura.ps1');
  writeFileSync(script, [
    'param($File, $Ready)',
    "$s = [IO.File]::Open($File, 'Create', 'ReadWrite', 'None')",
    '$s.WriteByte(1); $s.Flush()',
    "Set-Content -LiteralPath $Ready -Value ok",
    'Start-Sleep -Seconds 60',
  ].join('\r\n'));
  try {
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, file, ready];
    await assert.rejects(run('powershell.exe', args, { timeout: 6000 }), /passou de 6000 ms sem terminar/);
    assert.ok(existsSync(ready), 'PowerShell did not get to hold the file in 6 s');
    assert.doesNotThrow(() => rmSync(file), 'the partial file is still held');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('findProgram: a path with a folder must exist; a bare name is looked for in the PATH', () => {
  const files = new Set(['C:\\tools\\adb.exe', 'C:\\Outro\\scrcpy.exe']);
  const exists = (p) => files.has(p);
  const win = { exists, platform: 'win32' };
  assert.equal(findProgram('C:\\tools\\adb.exe', {}, win), 'C:\\tools\\adb.exe');
  assert.equal(findProgram('C:\\tools\\fastboot.exe', {}, win), null);
  assert.equal(findProgram('adb', { Path: 'C:\\vazio;"C:\\tools"' }, win), 'C:\\tools\\adb.exe', 'Windows names its PATH as it likes, and quotes folders');
  assert.equal(findProgram('scrcpy', { PATH: 'C:\\tools;C:\\Outro' }, win), 'C:\\Outro\\scrcpy.exe');
  assert.equal(findProgram('adb.bat', { PATH: 'C:\\tools' }, win), null, 'an extension of its own gets no .exe');
  assert.equal(findProgram('adb', {}, win), null);
  assert.equal(findProgram('', { PATH: 'C:\\tools' }, win), null);
});
