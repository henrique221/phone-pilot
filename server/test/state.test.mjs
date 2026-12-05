import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stateDir } from '../lib/config.mjs';
import {
  cliStateFile, fileSafe, ownerFile, scrcpyLockFile, scrcpyLogFile, scrcpyStateFile, trayStateFile,
} from '../lib/state.mjs';

test('state and logs live in the install folder, and each folder is made when first used', () => {
  const home = mkdtempSync(join(tmpdir(), 'borges-android-casa-'));
  try {
    const env = { BORGES_ANDROID_HOME: home };
    assert.equal(trayStateFile(env), join(home, 'state', 'tray.json'));
    assert.ok(!existsSync(join(home, 'state')), 'reading the tray file makes nothing');
    assert.equal(ownerFile('R5CT11111111', env), join(home, 'state', 'owner-R5CT11111111.json'));
    assert.ok(existsSync(join(home, 'state')));
    assert.equal(ownerFile('192.0.2.12:34985', env), join(home, 'state', 'owner-192.0.2.12_34985.json'));
    assert.equal(scrcpyStateFile(env), join(home, 'state', 'scrcpy.json'));
    assert.equal(scrcpyLockFile('XM0TEST00001', env), join(home, 'state', 'scrcpy-XM0TEST00001.lock'));
    assert.equal(cliStateFile(env), join(home, 'state', 'cli.json'));
    assert.ok(!existsSync(join(home, 'logs')));
    assert.equal(scrcpyLogFile('XM0TEST00001', env), join(home, 'logs', 'scrcpy-XM0TEST00001.log'));
    assert.ok(existsSync(join(home, 'logs')));
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('without BORGES_ANDROID_HOME, the folder is .borges-android in the user folder', () => {
  assert.equal(stateDir({}), join(homedir(), '.borges-android', 'state'));
  assert.equal(fileSafe('adb-R5CT11111111-AbCd._adb-tls-connect._tcp'), 'adb-R5CT11111111-AbCd._adb-tls-connect._tcp');
  assert.equal(fileSafe('a\\b/c:d e'), 'a_b_c_d_e');
});
