// One round of the scheduled poster: check the limits, take the oldest due post in the queue, have Claude Code
// publish it from the phone (or rehearse it), record the outcome and move the post where it belongs.

import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { findConfiguredPhone, homeDir, loadConfig, logsDir, postsDir, stateDir } from '../../server/lib/config.mjs';
import {
  MAX_COMMAND_LINE, SERVER_PATH, childEnv, claudeArgs, commandLine, findClaude, mcpConfig, readAnswer, spawnRunner, systemPrompt, userMessage,
} from './agent.mjs';
import { appendHistory, nextAllowed, postState, readHistory } from './history.mjs';
import { isInside, listQueue, movePost, readPost, samePath, validatePost } from './posts.mjs';
import { renderGuide } from './recipes.mjs';

export const MODE_LABEL = { publish: 'publicar', rehearse: 'ensaio' };
const pad = (n) => String(n).padStart(2, '0');
export const shortTime = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const logTime = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export function layout(env) {
  const posts = postsDir(env);
  return {
    home: homeDir(env),
    queue: join(posts, 'queue'),
    done: join(posts, 'done'),
    failed: join(posts, 'failed'),
    history: join(posts, 'history.jsonl'),
    lock: join(stateDir(env), 'poster.lock'),
    log: join(logsDir(env), 'poster.log'),
  };
}

// say: the console only (waiting, nothing to do). note: the console and logs\poster.log.
export function makeLog(file, { now = () => new Date(), out = (s) => console.log(s) } = {}) {
  const write = (line) => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      try {
        if (statSync(file).size > 1_000_000) renameSync(file, `${file}.1`);
      } catch {
        // no log yet
      }
      appendFileSync(file, `${line}\n`, 'utf8');
    } catch {
      // a log that cannot be written must not stop a post
    }
  };
  return {
    say: (msg) => out(msg),
    note: (msg) => {
      out(msg);
      write(`${logTime(now())} ${msg}`);
    },
  };
}

const defaultPidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

// state\poster.lock keeps two rounds apart. A lock whose process is gone, or older than staleMs, is taken over.
export function acquireLock(file, { staleMs, now = Date.now(), pidAlive = defaultPidAlive, pid = process.pid } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  const mine = { pid, at: now };
  const take = () => {
    try {
      writeFileSync(file, JSON.stringify(mine), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code === 'EEXIST') return false;
      throw e;
    }
  };
  if (take()) return { ok: true, lock: mine };
  let held = null;
  let age = 0;
  try {
    age = now - statSync(file).mtimeMs;
    held = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    held = null;
  }
  // An empty lock a few seconds old is another round still writing it.
  if (!held && age < 5000) return { ok: false, held: { pid: 0, at: now - age } };
  if (held && now - Number(held.at) < staleMs && pidAlive(Number(held.pid))) return { ok: false, held };
  rmSync(file, { force: true });
  return take() ? { ok: true, lock: mine, tookOver: held } : { ok: false, held };
}

export function releaseLock(file, lock) {
  try {
    const held = JSON.parse(readFileSync(file, 'utf8'));
    if (held.pid === lock.pid && held.at === lock.at) rmSync(file, { force: true });
  } catch {
    // already gone
  }
}

// The phones to try, in order: posting.phone (or the default one), then posting.fallbackPhones.
export function choosePhones(config) {
  const out = [];
  const one = (want) => {
    if (!want) {
      const def = config.phones.find((p) => p.default);
      return def ? { serial: def.serial, name: def.name } : { serial: '', name: 'o celular ligado' };
    }
    const hit = findConfiguredPhone(config, want);
    if (hit) return { serial: hit.serial, name: hit.name };
    if (/^[\w.:-]+$/.test(want)) return { serial: want, name: want };
    return { serial: '', name: want, problem: `"${want}" não bate com nenhum celular do config.json` };
  };
  for (const want of [config.posting.phone, ...config.posting.fallbackPhones]) {
    const phone = one(want);
    const id = phone.serial || `?${phone.name}`;
    if (!out.some((p) => (p.serial || `?${p.name}`) === id)) out.push(phone);
  }
  return out;
}

// Everything one agent run needs, without running it. Throws on a guide that cannot be rendered.
export function prepareRun(post, phone, ctx, mcpConfigPath = '<mcp.json>') {
  const { config, home, mode } = ctx;
  const n = config.posting.networks[post.network];
  const guide = renderGuide(post.network, config, { home, account: post.account, step: mode, phone: phone.serial });
  const system = systemPrompt({ label: n.label, mode, guide });
  const message = userMessage(post, { label: n.label, account: post.account || n.account });
  const mcp = mcpConfig({ node: ctx.node, server: ctx.server, home, serial: phone.serial });
  const args = claudeArgs({ mcpConfigPath, system, model: config.posting.scheduler.model, effort: ctx.effort });
  return { system, message, mcp, args };
}

async function runAgent(post, phone, ctx) {
  if (phone.problem) return { status: 'blocked', detail: phone.problem };
  const claude = ctx.claude || ctx.findClaude(ctx.env);
  if (!claude) return { problem: 'setup', detail: 'não achei o claude.exe (Claude Code). Instale o Claude Code ou passe --claude.' };
  if (!existsSync(ctx.server)) return { problem: 'setup', detail: `não achei o servidor do phone-pilot em ${ctx.server}` };
  const work = mkdtempSync(join(tmpdir(), 'phone-pilot-poster-'));
  try {
    const mcpPath = join(work, 'mcp.json');
    let prepared;
    try {
      prepared = prepareRun(post, phone, ctx, mcpPath);
    } catch (e) {
      return { problem: 'setup', detail: e.message };
    }
    if (commandLine(claude, prepared.args).length > MAX_COMMAND_LINE) {
      return { problem: 'setup', detail: `o guia de ${post.network} ficou longo demais para a linha de comando do Windows; encurte-o` };
    }
    writeFileSync(mcpPath, JSON.stringify(prepared.mcp, null, 2), 'utf8');
    const result = await ctx.runner({
      command: claude,
      args: prepared.args,
      input: prepared.message,
      env: childEnv(ctx.env),
      cwd: work,
      timeoutMs: ctx.config.posting.scheduler.timeoutSeconds * 1000,
    });
    return readAnswer(result, ctx.config.posting.scheduler.timeoutSeconds);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
}

function locate(file, queueDir) {
  const given = resolve(file);
  if (existsSync(given)) return given;
  const inQueue = join(queueDir, basename(file));
  return existsSync(inQueue) ? inQueue : '';
}

const sharedMedia = (post, queue) => new Set(queue.filter((p) => p !== post).flatMap((p) => p.media.map((m) => samePath(m.path))));

function waitMessage({ at, reason }, scheduler) {
  const when = shortTime(at);
  if (reason === 'gap') return `Esperando o intervalo de ${scheduler.minMinutesBetweenPosts} min entre posts. Próximo horário: ${when}.`;
  if (reason === 'cap') return `Já saíram ${scheduler.maxPostsPerDay} posts hoje, o limite do dia. Próximo horário: ${when}.`;
  if (reason === 'blocked') return `Nenhum celular pôde postar há pouco. Nova tentativa a partir de ${when}.`;
  return `Fora do horário (${scheduler.activeHours.from} às ${scheduler.activeHours.to}). Próximo horário: ${when}.`;
}

// Moves a post out of the queue and says so in the history. Returns where it went, or '' when it could not.
function retire(post, where, ctx, { entry = null, queue = [] } = {}) {
  const to = where === 'done' ? ctx.paths.done : ctx.paths.failed;
  try {
    const moved = movePost(post, to, ctx.paths.queue, { shared: sharedMedia(post, queue), now: ctx.now() });
    ctx.log.note(`${post.name} foi para ${where === 'done' ? 'done' : 'failed'}: ${moved}`);
    if (!entry) {
      appendHistory(ctx.paths.history, { at: ctx.now().toISOString(), file: post.name, key: post.key, network: post.network, status: 'moved', moved: where, detail: `moved to ${where}` });
    }
    return where;
  } catch (e) {
    ctx.log.note(`ERRO não deu para mover ${post.name} para ${where}: ${e.message}`);
    return '';
  }
}

// Posts that already went out, or ran out of attempts, leave the queue before anything else happens.
function sweep(queue, history, ctx) {
  const left = [];
  for (const post of queue) {
    const state = postState(history, post, ctx.config.posting.scheduler.maxAttempts);
    const where = state.done ? 'done' : state.gaveUp ? 'failed' : '';
    if (where && retire(post, where, ctx, { queue })) continue;
    left.push(post);
  }
  return left;
}

function pickPost(queue, history, ctx) {
  const { mode, log } = ctx;
  const { scheduler } = ctx.config.posting;
  const slot = nextAllowed(history, { scheduler, mode, from: ctx.now() });
  if (slot.at > ctx.now()) {
    log.say(waitMessage(slot, scheduler));
    return { result: { code: 0, status: 'wait', next: slot.at } };
  }
  const now = ctx.now();
  const valid = queue.filter((p) => !p.invalid.length);
  for (const p of queue.filter((q) => q.invalid.length)) log.say(`${p.name} não sai: ${p.invalid.join('; ')}.`);
  const due = valid.filter((p) => p.dueAt <= now);
  const ready = due.filter((p) => !(mode === 'rehearse' && postState(history, p, scheduler.maxAttempts).rehearsed));
  if (ready.length) return { post: ready[0] };
  if (due.length) log.say('Os posts que já podem sair foram ensaiados. Para publicá-los, mude posting.scheduler.mode para "publish".');
  else log.say(valid.length ? 'Nenhum post da fila chegou à hora ainda.' : 'Nada para postar: a fila está vazia.');
  return { result: { code: 0, status: 'idle' } };
}

function printDry(post, phone, ctx) {
  const claude = ctx.claude || ctx.findClaude(ctx.env) || 'claude';
  const { system, message, mcp, args } = prepareRun(post, phone, ctx);
  const shown = args.map((a) => (a === system ? '<prompt de sistema abaixo>' : a));
  ctx.log.say([
    `Ensaio a seco (--dry): ${post.name} no ${ctx.config.posting.networks[post.network].label}, modo ${MODE_LABEL[ctx.mode]}, pelo ${phone.name}. O Claude Code não foi chamado.`,
    '',
    '--- comando (a mensagem vai pela entrada padrão) ---',
    commandLine(claude, shown),
    '',
    '--- mcp.json (num arquivo temporário) ---',
    JSON.stringify(mcp, null, 2),
    '',
    `--- prompt de sistema (${system.length} caracteres) ---`,
    system,
    '',
    '--- mensagem ---',
    message,
  ].join('\n'));
}

async function attemptPost(post, ctx, queue, history) {
  const { log, mode, config } = ctx;
  const n = config.posting.networks[post.network];
  const phones = choosePhones(config);
  const maxAttempts = config.posting.scheduler.maxAttempts;
  log.note(`${mode === 'rehearse' ? 'Ensaiando' : 'Publicando'} ${post.name} no ${n.label} pelo ${phones[0].name}.`);
  for (const [i, phone] of phones.entries()) {
    const started = Date.now();
    const answer = await runAgent(post, phone, ctx);
    if (answer.problem === 'setup') {
      log.note(`ERRO ${answer.detail}`);
      return { code: 1, status: 'setup', detail: answer.detail };
    }
    let { status, detail } = answer;
    if (answer.problem === 'limit') status = 'blocked';
    if (mode === 'publish' && status === 'rehearsed') [status, detail] = ['failed', `The agent rehearsed instead of publishing. ${detail}`];
    if (mode === 'rehearse' && status === 'posted') log.note(`ATENÇÃO: o post ${post.name} foi publicado durante um ensaio.`);
    const entry = {
      at: ctx.now().toISOString(), file: post.name, key: post.key, network: post.network, account: post.account || n.account,
      mode, phone: phone.name, status, detail: String(detail || '').slice(0, 500), seconds: Math.round((Date.now() - started) / 1000),
    };
    const tryNext = status === 'blocked' && answer.problem !== 'limit' && i < phones.length - 1;
    if (tryNext) {
      appendHistory(ctx.paths.history, entry);
      history.push(entry);
      log.note(`blocked pelo ${phone.name}: ${entry.detail} Tentando o ${phones[i + 1].name}.`);
      continue;
    }
    if (post.inQueue) {
      let where = '';
      if (status === 'posted' || status === 'already_posted') where = 'done';
      else if (status === 'failed' && postState([...history, entry], post, maxAttempts).failures >= maxAttempts) where = 'failed';
      if (where && retire(post, where, ctx, { entry, queue })) entry.moved = where;
    }
    appendHistory(ctx.paths.history, entry);
    log.note(`${status}: ${post.name} no ${n.label} pelo ${phone.name} (${entry.seconds} s). ${entry.detail}`);
    const ok = ['posted', 'already_posted', 'rehearsed'].includes(status);
    return { code: ok ? 0 : 1, status, detail: entry.detail, post: post.name, phone: phone.name, moved: entry.moved || '' };
  }
  return { code: 1, status: 'blocked' };
}

// opts: { file, mode, dry, effort, claude }. deps (for tests): { env, now, runner, pidAlive, findClaude, out, node, server }.
export async function runRound(opts = {}, deps = {}) {
  const env = deps.env || process.env;
  const now = deps.now || (() => new Date());
  const paths = layout(env);
  const log = makeLog(paths.log, { now, out: deps.out });
  const { config, error } = loadConfig(env);
  if (error) {
    log.note(`ERRO ${error} O robô não posta com o config.json quebrado.`);
    return { code: 1, status: 'config' };
  }
  const { scheduler } = config.posting;
  const ctx = {
    env, now, log, paths, config,
    home: paths.home,
    mode: opts.mode || scheduler.mode,
    effort: opts.effort,
    claude: opts.claude || '',
    runner: deps.runner || spawnRunner,
    findClaude: deps.findClaude || findClaude,
    node: deps.node || process.execPath,
    server: deps.server || SERVER_PATH,
  };
  if (!scheduler.enabled && !opts.file) {
    log.say('O robô está desligado (posting.scheduler.enabled no config.json). Nada a fazer.');
    return { code: 0, status: 'off' };
  }
  let lock = null;
  if (!opts.dry) {
    const staleMs = (scheduler.timeoutSeconds * (1 + config.posting.fallbackPhones.length) + 300) * 1000;
    const got = acquireLock(paths.lock, { staleMs, now: now().getTime(), pidAlive: deps.pidAlive });
    if (!got.ok) {
      log.say(`Outra rodada está em andamento (processo ${got.held?.pid || '?'}, desde ${shortTime(new Date(Number(got.held?.at) || now()))}).`);
      return { code: 0, status: 'locked' };
    }
    if (got.tookOver) log.note(`A trava de uma rodada anterior (processo ${got.tookOver.pid}) estava velha e foi desfeita.`);
    lock = got.lock;
  }
  try {
    for (const dir of [paths.queue, paths.done, paths.failed]) mkdirSync(dir, { recursive: true });
    const history = readHistory(paths.history);
    let queue = listQueue(paths.queue, config, ctx.home);
    if (!opts.dry) queue = sweep(queue, history, ctx);
    let post;
    if (opts.file) {
      const file = locate(opts.file, paths.queue);
      if (!file) {
        log.say(`Não achei o post ${opts.file}.`);
        return { code: 2, status: 'missing' };
      }
      post = queue.find((p) => samePath(p.file) === samePath(file)) || readPost(file);
      post.invalid = validatePost(post, config, ctx.home);
      if (post.invalid.length) {
        log.say(`${post.name} não sai: ${post.invalid.join('; ')}.`);
        return { code: 1, status: 'invalid', problems: post.invalid };
      }
      post.inQueue = samePath(dirname(file)) === samePath(paths.queue) && isInside(file, paths.queue);
    } else {
      const picked = pickPost(queue, history, ctx);
      if (!picked.post) return picked.result;
      post = picked.post;
      post.inQueue = true;
    }
    if (opts.dry) {
      printDry(post, choosePhones(config)[0], ctx);
      return { code: 0, status: 'dry', post: post.name };
    }
    return await attemptPost(post, ctx, queue, history);
  } finally {
    if (lock) releaseLock(paths.lock, lock);
  }
}
