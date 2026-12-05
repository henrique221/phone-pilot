// `node server.mjs doctor`: what the installer, or someone chasing a problem, needs to know, as one JSON object.
// Never throws: whatever fails becomes an error field. A program that is not found is never run.
import { findProgram } from './adb.mjs';
import { resolveTool } from './config.mjs';

const VERSION_ARGS = { adb: ['version'], scrcpy: ['--version'], ffmpeg: ['-version'] };
const MIN_NODE = 22;

// adb prints its protocol version first and the platform-tools release on the "Version" line, which is the one
// that tells two copies apart.
export function parseVersion(tool, out) {
  const s = String(out ?? '');
  if (tool === 'adb') return /^Version (\S+)/m.exec(s)?.[1] || /Android Debug Bridge version (\S+)/.exec(s)?.[1] || '';
  if (tool === 'scrcpy') return /^scrcpy (\S+)/m.exec(s)?.[1] || '';
  return /^ffmpeg version (\S+)/m.exec(s)?.[1] || '';
}

export function nodeInfo(version = process.versions.node) {
  return { version, ok: Number(String(version).split('.')[0]) >= MIN_NODE };
}

async function checkTool(tool, config, { env, run, find }) {
  const path = resolveTool(tool, config, env);
  const exe = find(path, env);
  if (!exe) return { path, found: false, version: '', error: `${path} não encontrado` };
  try {
    const r = await run(exe, VERSION_ARGS[tool], { timeout: 10000 });
    const version = parseVersion(tool, `${r.stdout}\n${r.stderr}`);
    return { path: exe, found: true, version, error: version || r.code === 0 ? '' : `saiu com código ${r.code}: ${`${r.stderr || r.stdout}`.trim().slice(0, 200)}` };
  } catch (e) {
    return { path: exe, found: true, version: '', error: e.message };
  }
}

async function checkPhones(config, adb, listPhones) {
  const configured = config.phones.length;
  const none = { configured, inAdb: 0, ready: 0, list: [] };
  if (!adb.found) return { ...none, error: 'sem adb, não dá para ver os celulares' };
  try {
    const list = await listPhones();
    return { configured, inAdb: list.filter((r) => r.id).length, ready: list.filter((r) => r.state === 'device').length, list, error: '' };
  } catch (e) {
    return { ...none, error: e.message };
  }
}

// loaded: what watchConfig or loadConfig gave. run: lib/adb.mjs's run. listPhones: the rows `phones` prints.
export async function doctorReport({ loaded, version = '', env = process.env, run, listPhones, find = findProgram }) {
  const { config } = loaded;
  const [adb, scrcpy, ffmpeg] = await Promise.all(['adb', 'scrcpy', 'ffmpeg'].map((t) => checkTool(t, config, { env, run, find })));
  return {
    server: { version },
    node: nodeInfo(),
    home: loaded.home,
    config: { path: loaded.path, exists: loaded.exists, error: loaded.error, phones: config.phones.length },
    adb,
    scrcpy,
    ffmpeg,
    phones: await checkPhones(config, adb, listPhones),
  };
}
