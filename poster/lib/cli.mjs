// The poster's command line: run (one round), status (queue, recent results, next allowed time) and new
// (a template post in the queue).

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from '../../server/lib/config.mjs';
import { nextAllowed, postState, projectSlots, readHistory, SUCCESS } from './history.mjs';
import { listQueue, parseWhen, postTemplate, stamp } from './posts.mjs';
import { choosePhones, layout, MODE_LABEL, runRound, shortTime } from './run.mjs';

export const USAGE = `Uso: node poster.mjs <comando> [opções]

Comandos
  run      Uma rodada: pega o post mais antigo cuja hora chegou e posta pelo celular.
  status   Mostra a fila, os últimos resultados e o próximo horário livre.
  new      Cria um post modelo na fila, para você escrever o texto.

Opções
  --home <pasta>            Pasta de instalação (padrão: BORGES_ANDROID_HOME ou %USERPROFILE%\\.borges-android).
  --file <post>             run: posta este arquivo agora, mesmo fora do horário, dos limites ou com o robô desligado.
  --rehearse, --publish     run: o modo desta rodada (padrão: posting.scheduler.mode).
  --dry                     run: mostra o prompt e o comando sem chamar o Claude Code.
  --effort <nível>          run: esforço do modelo (padrão medium; none deixa o do Claude Code).
  --claude <caminho>        run: o claude.exe a usar.
  --network <rede>          new: a rede do post (obrigatório).
  --when "AAAA-MM-DD HH:MM" new: quando o post sai, em hora local.
  --account <conta>         new: a conta ou página que posta.`;

const OPTIONS = {
  home: { type: 'string' },
  file: { type: 'string' },
  rehearse: { type: 'boolean' },
  publish: { type: 'boolean' },
  dry: { type: 'boolean' },
  effort: { type: 'string' },
  claude: { type: 'string' },
  network: { type: 'string' },
  when: { type: 'string' },
  account: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);

function postLine(post, state, slot, ctx) {
  const due = post.when ? shortTime(post.when) : 'sem hora'.padEnd(11);
  const label = (ctx.config.posting.networks[post.network]?.label || post.network || '?').padEnd(9);
  let what;
  if (post.invalid.length) what = `não sai: ${post.invalid.join('; ')}`;
  else if (state.done) what = 'já publicado; vai para done na próxima rodada';
  else if (state.gaveUp) what = 'esgotou as tentativas; vai para failed na próxima rodada';
  else if (ctx.mode === 'rehearse' && state.rehearsed) what = 'já ensaiado; sai quando o modo for publish';
  else if (!ctx.config.posting.scheduler.enabled) what = 'pronto; o robô está desligado';
  else what = `sai a partir de ${shortTime(slot)}`;
  if (state.failures) what += ` (${state.failures} de ${ctx.config.posting.scheduler.maxAttempts} tentativas falharam)`;
  return `  ${due}  ${label}  ${post.name}  ${what}`;
}

export function statusReport(env, now = new Date()) {
  const paths = layout(env);
  const { config, error, path } = loadConfig(env);
  const { scheduler } = config.posting;
  const mode = scheduler.mode;
  const lines = [];
  if (error) lines.push(`ATENÇÃO: ${error}`);
  lines.push(`Robô: ${scheduler.enabled ? 'ligado' : 'desligado'}, modo ${MODE_LABEL[mode]} (${mode}). Configuração: ${path}`);
  lines.push(`Horário ${scheduler.activeHours.from} às ${scheduler.activeHours.to}, uma rodada a cada ${scheduler.everyMinutes} min. Intervalo mínimo ${scheduler.minMinutesBetweenPosts} min, até ${scheduler.maxPostsPerDay} por dia, ${scheduler.maxAttempts} tentativas por post.`);
  const phones = choosePhones(config);
  lines.push(`Celular: ${phones[0].name}${phones.length > 1 ? `; reservas: ${phones.slice(1).map((p) => p.name).join(', ')}` : ''}.`);
  const history = readHistory(paths.history);
  const today = history.filter((e) => e.status === SUCCESS[mode] && new Date(e.at).toDateString() === now.toDateString()).length;
  const next = nextAllowed(history, { scheduler, mode, from: now });
  lines.push(`Hoje: ${today} de ${scheduler.maxPostsPerDay}. Próximo horário livre: ${next.at <= now ? 'agora' : shortTime(next.at)}.`);
  const queue = listQueue(paths.queue, config, paths.home);
  const ctx = { config, mode };
  const states = queue.map((p) => postState(history, p, scheduler.maxAttempts));
  const ready = queue.filter((p, i) => !p.invalid.length && !states[i].done && !states[i].gaveUp && !(mode === 'rehearse' && states[i].rehearsed));
  const slots = new Map(projectSlots(history, ready, { scheduler, mode, now }).map((at, i) => [ready[i], at]));
  lines.push('', `Fila (${queue.length}): ${paths.queue}`);
  if (!queue.length) lines.push('  vazia');
  queue.forEach((p, i) => lines.push(postLine(p, states[i], slots.get(p), ctx)));
  lines.push('', 'Últimos resultados:');
  const recent = history.slice(-8);
  if (!recent.length) lines.push('  nenhum ainda');
  for (const e of recent) {
    const label = config.posting.networks[e.network]?.label || e.network || '';
    lines.push(`  ${shortTime(new Date(e.at))}  ${String(e.status).padEnd(14)} ${label.padEnd(9)}  ${e.file || ''}${e.phone ? `  ${e.phone}` : ''}${e.moved ? `  -> ${e.moved}` : ''}  ${cut(String(e.detail || ''), 120)}`);
  }
  return lines.join('\n');
}

export function newPost({ network, when = '', account = '' }, env, now = new Date()) {
  const { config } = loadConfig(env);
  const key = String(network || '').trim().toLowerCase();
  const n = config.posting.networks[key];
  if (!n) throw new Error(`Rede desconhecida: "${network}". As do config.json: ${Object.keys(config.posting.networks).join(', ')}.`);
  if (when && parseWhen(when).error) throw new Error(parseWhen(when).error);
  const { queue } = layout(env);
  mkdirSync(queue, { recursive: true });
  let file = join(queue, `${stamp(now)}-${key}.md`);
  for (let i = 2; existsSync(file); i += 1) file = join(queue, `${stamp(now)}-${key}-${i}.md`);
  writeFileSync(file, postTemplate({ network: key, account, when }), 'utf8');
  return { file, enabled: n.enabled, label: n.label };
}

// Returns the exit code. deps go to runRound (tests); deps.out prints.
export async function main(argv, deps = {}) {
  const out = deps.out || ((s) => console.log(s));
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    out(`${e.message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const command = positionals[0];
  if (values.help || !command || command === 'help') {
    out(USAGE);
    return command || values.help ? 0 : 2;
  }
  const env = { ...(deps.env || process.env) };
  if (values.home) env.BORGES_ANDROID_HOME = resolve(values.home);
  if (command === 'status') {
    out(statusReport(env, deps.now ? deps.now() : new Date()));
    return 0;
  }
  if (command === 'new') {
    if (!values.network) {
      out('Passe --network, por exemplo: node poster.mjs new --network linkedin');
      return 2;
    }
    try {
      const made = newPost({ network: values.network, when: values.when, account: values.account }, env, deps.now ? deps.now() : new Date());
      out(`Post modelo criado: ${made.file}\nEscreva o texto embaixo do cabeçalho. Sem texto, o robô não posta.`);
      if (!made.enabled) out(`Atenção: ${made.label} está desligada no config.json.`);
      return 0;
    } catch (e) {
      out(e.message);
      return 2;
    }
  }
  if (command === 'run') {
    if (values.rehearse && values.publish) {
      out('Use --rehearse ou --publish, não os dois.');
      return 2;
    }
    const opts = {
      file: values.file,
      mode: values.rehearse ? 'rehearse' : values.publish ? 'publish' : undefined,
      dry: Boolean(values.dry),
      effort: values.effort === undefined ? undefined : values.effort === 'none' ? '' : values.effort,
      claude: values.claude ? resolve(values.claude) : '',
    };
    const result = await runRound(opts, { ...deps, env, out });
    return result.code;
  }
  out(`Comando desconhecido: ${command}\n\n${USAGE}`);
  return 2;
}
