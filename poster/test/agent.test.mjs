import assert from 'node:assert/strict';
import { delimiter, join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  API_KEY_VARIABLES, DENIED_TOOLS, RESULT_SCHEMA, SERVER_PATH, childEnv, claudeArgs, commandLine, findClaude, mcpConfig, quoteArg, readAnswer,
  systemPrompt, userMessage,
} from '../lib/agent.mjs';
import { answer } from './helpers.mjs';

const valueOf = (args, flag) => args[args.indexOf(flag) + 1];

describe('the claude command line', () => {
  test('only the borges-android tools, JSON out, nothing saved', () => {
    const args = claudeArgs({ mcpConfigPath: 'C:\\t\\mcp.json', system: 'SYSTEM', model: 'sonnet' });
    assert.deepEqual(args.slice(0, 3), ['--print', '--output-format', 'json']);
    assert.deepEqual(JSON.parse(valueOf(args, '--json-schema')), RESULT_SCHEMA);
    assert.equal(valueOf(args, '--tools'), '');
    for (const flag of ['--restricted', '--strict-mcp-config', '--no-session-persistence']) assert.ok(args.includes(flag), flag);
    assert.equal(valueOf(args, '--mcp-config'), 'C:\\t\\mcp.json');
    assert.equal(valueOf(args, '--allowedTools'), 'mcp__borges-android');
    assert.deepEqual(valueOf(args, '--disallowedTools').split(','), DENIED_TOOLS);
    assert.ok(DENIED_TOOLS.includes('mcp__borges-android__pull_media'));
    assert.equal(valueOf(args, '--system-prompt'), 'SYSTEM');
    assert.equal(valueOf(args, '--model'), 'sonnet');
    assert.equal(valueOf(args, '--effort'), 'medium');
    assert.equal(claudeArgs({ mcpConfigPath: 'm', system: 's', model: 'm', effort: '' }).includes('--effort'), false);
  });

  test('the schema allows exactly the five statuses', () => {
    assert.deepEqual(RESULT_SCHEMA.properties.status.enum, ['posted', 'already_posted', 'rehearsed', 'failed', 'blocked']);
    assert.deepEqual(RESULT_SCHEMA.required, ['status', 'detail']);
  });

  test('arguments are quoted the way Windows reads them back', () => {
    assert.equal(quoteArg(''), '""');
    assert.equal(quoteArg('plain'), 'plain');
    assert.equal(quoteArg('two words'), '"two words"');
    assert.equal(quoteArg('say "hi"'), '"say \\"hi\\""');
    assert.equal(quoteArg('C:\\dir with space\\'), '"C:\\dir with space\\\\"');
    assert.equal(commandLine('C:\\a b\\claude.exe', ['--tools', '']), '"C:\\a b\\claude.exe" --tools ""');
  });
});

describe('the MCP config', () => {
  test('the server beside the poster, as the poster, on the chosen phone', () => {
    const cfg = mcpConfig({ node: 'node.exe', home: 'C:\\h', serial: 'PHONE0002' });
    assert.deepEqual(cfg, {
      mcpServers: {
        'borges-android': {
          type: 'stdio', command: 'node.exe', args: [SERVER_PATH],
          env: { BORGES_ANDROID_HOME: 'C:\\h', BORGES_ANDROID_OWNER: 'poster', BORGES_ANDROID_SERIAL: 'PHONE0002' },
        },
      },
    });
    assert.equal(SERVER_PATH, resolve(fileURLToPath(import.meta.url), '..', '..', '..', 'server', 'server.mjs'));
    assert.equal('BORGES_ANDROID_SERIAL' in mcpConfig({ node: 'n', home: 'h' }).mcpServers['borges-android'].env, false);
  });

  test('no API key reaches claude, whatever its case', () => {
    const env = childEnv({ PATH: 'x', ANTHROPIC_API_KEY: 'a', anthropic_auth_token: 'b', OTHER: 'c' });
    assert.deepEqual(env, { PATH: 'x', OTHER: 'c' });
    assert.deepEqual(API_KEY_VARIABLES, ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']);
  });
});

describe('the prompt', () => {
  const post = {
    name: 'p.md', whenRaw: '2026-12-05 09:00', text: 'Olá ✨\n\nLast line.',
    media: [{ path: 'C:\\q\\a.png', kind: 'image' }, { path: 'C:\\q\\b.mp4', kind: 'video' }],
  };

  test('general rules, the mode, then the guide', () => {
    const rehearse = systemPrompt({ label: 'LinkedIn', mode: 'rehearse', guide: 'GUIDE TEXT' });
    assert.match(rehearse, /^You publish one queued post on LinkedIn/);
    assert.match(rehearse, /This is a rehearsal: .*Do NOT publish/);
    assert.ok(rehearse.indexOf('Never type a password') < rehearse.indexOf('# Guide for LinkedIn'));
    assert.ok(rehearse.trimEnd().endsWith('GUIDE TEXT'));
    const publish = systemPrompt({ label: 'X', mode: 'publish', guide: 'G' });
    assert.match(publish, /This is a real run: publish the post, once\./);
    assert.doesNotMatch(publish, /This is a rehearsal|Do NOT publish/);
  });

  test('the message holds the exact text and the media as absolute paths, in order', () => {
    const msg = userMessage(post, { label: 'LinkedIn', account: 'Página' });
    assert.ok(msg.includes('<post>\nOlá ✨\n\nLast line.\n</post>'));
    assert.match(msg, /scheduled for 2026-12-05 09:00 \(local time\)/);
    assert.match(msg, /Account: Página\./);
    assert.ok(msg.indexOf('1. C:\\q\\a.png (image)') < msg.indexOf('2. C:\\q\\b.mp4 (video)'));
    const plain = userMessage({ ...post, whenRaw: '', media: [] }, { label: 'X', account: '' });
    assert.match(plain, /No files to attach: the post is text only\./);
    assert.match(plain, /Account: the account signed in to the app\./);
  });
});

describe('reading the answer', () => {
  test('the structured status, or the same JSON in result', () => {
    assert.deepEqual(readAnswer(answer('posted', ' At the top. '), 720), { status: 'posted', detail: 'At the top.' });
    const inResult = { code: 0, stdout: JSON.stringify({ subtype: 'success', is_error: false, result: '{"status":"blocked","detail":"locked"}' }) };
    assert.deepEqual(readAnswer(inResult, 720), { status: 'blocked', detail: 'locked' });
  });

  test('anything else is a failed attempt', () => {
    assert.match(readAnswer({ code: 0, stdout: JSON.stringify({ subtype: 'success', is_error: false, structured_output: { status: 'published' } }) }, 1).detail, /unknown status/);
    assert.equal(readAnswer({ code: 0, stdout: JSON.stringify({ subtype: 'success', is_error: false, result: 'I did it' }) }, 1).status, 'failed');
    assert.equal(readAnswer({ code: 1, stdout: JSON.stringify({ subtype: 'error_max_turns', is_error: true }) }, 1).status, 'failed');
    assert.equal(readAnswer({ code: 3, stdout: 'not json', stderr: 'boom' }, 1).status, 'failed');
    assert.deepEqual(readAnswer({ code: null, stdout: '', timedOut: true }, 720), { status: 'failed', detail: 'Claude Code took more than 720 s and was stopped.' });
  });

  test('a missing login or claude is the user\'s to fix; a usage limit waits', () => {
    const login = { code: 1, stdout: JSON.stringify({ subtype: 'success', is_error: true, result: 'Invalid API key · Please run /login' }) };
    assert.equal(readAnswer(login, 1).problem, 'setup');
    assert.equal(readAnswer({ code: null, stdout: '', error: 'spawn claude.exe ENOENT' }, 1).problem, 'setup');
    const limit = { code: 1, stdout: JSON.stringify({ subtype: 'success', is_error: true, result: 'Claude AI usage limit reached|1765000000' }) };
    assert.equal(readAnswer(limit, 1).problem, 'limit');
  });
});

describe('finding claude', () => {
  const has = (...paths) => (p) => paths.includes(p);

  test('BORGES_CLAUDE, then the npm install, the native install and the PATH', () => {
    assert.equal(findClaude({ BORGES_CLAUDE: 'D:\\c.exe' }, () => false, 'win32'), 'D:\\c.exe');
    const npm = join('C:\\U\\AppData\\Roaming', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    const native = join('C:\\U', '.local', 'bin', 'claude.exe');
    const onPath = join('C:\\tools', 'claude.exe');
    const env = { APPDATA: 'C:\\U\\AppData\\Roaming', USERPROFILE: 'C:\\U', Path: ['C:\\nothing', 'C:\\tools'].join(delimiter) };
    assert.equal(findClaude(env, has(npm, native, onPath), 'win32'), npm);
    assert.equal(findClaude(env, has(native, onPath), 'win32'), native);
    assert.equal(findClaude(env, has(onPath), 'win32'), onPath);
    assert.equal(findClaude(env, has(), 'win32'), '');
  });
});
