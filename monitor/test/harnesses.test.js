'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { HARNESSES, harnessNames, getHarness, QUERY } = require('../lib/harnesses');
const { harnessCommand } = require('../server/src/runner/index.ts');
const { childEnv } = require('../lib/harnesses/shared');

const noRun = { query: QUERY, model: null, session: null, allow: {}, tools: [] };

test('every adapter has name, bin and command; the registry lists all three', () => {
  for (const name of ['claude', 'gemini', 'codex', 'opencode']) {
    const a = HARNESSES[name];
    assert.equal(a.name, name);
    assert.equal(typeof a.bin, 'string');
    assert.equal(typeof a.command, 'function');
  }
  assert.deepEqual(harnessNames().sort(), ['claude', 'codex', 'gemini', 'opencode']);
});

test('command args are plain strings on every platform, no SECRET prompt text in them', () => {
  for (const name of harnessNames()) {
    for (const platform of ['linux', 'win32']) {
      const cmd = HARNESSES[name].command(noRun, platform); // the prompt is never part of run: only the constant QUERY
      assert.equal(typeof cmd.cmd, 'string');
      assert.ok(Array.isArray(cmd.args));
      assert.ok(cmd.args.every((a) => typeof a === 'string'));
    }
  }
});

test('claude runs directly on linux and through cmd.exe on win32, so a claude.cmd earlier on PATH wins', () => {
  const run = { ...noRun, allow: { verify: true } };
  const linux = HARNESSES.claude.command(run, 'linux');
  assert.equal(linux.cmd, 'claude');
  assert.ok(linux.args.includes('Bash(npm run verify)'));
  const win = HARNESSES.claude.command(run, 'win32');
  assert.match(win.cmd, /cmd(\.exe)?$/i);
  assert.equal(win.verbatim, true);
  assert.match(win.args.at(-1), /^"claude -p "Follow .+" .*"Bash\(npm run verify\)""$/);
});

test('codex (unverified) reads the prompt from stdin on linux', () => {
  assert.deepEqual(HARNESSES.codex.command(noRun, 'linux').args, ['exec', '--sandbox', 'workspace-write', '-']);
  // Jira sync runs outside a git repo: codex needs --skip-git-repo-check there, and only there.
  assert.deepEqual(harnessCommand('codex', { sync: true, tools: [] }, 'linux').args, ['exec', '--sandbox', 'workspace-write', '--skip-git-repo-check', '-']);
});

test('getHarness: unknown name throws the Vietnamese message', () => {
  assert.throws(() => getHarness('cursor'), /không hỗ trợ/);
  assert.equal(getHarness('gemini').bin, 'gemini');
});

test('every adapter declares permissions with a boolean scoped flag', () => {
  for (const name of harnessNames()) {
    const p = HARNESSES[name].permissions;
    assert.equal(typeof p, 'object', name);
    assert.equal(typeof p.scoped, 'boolean', name);
  }
  assert.equal(HARNESSES.claude.permissions.scoped, true);
  assert.equal(HARNESSES.opencode.permissions.scoped, false);
  assert.equal(HARNESSES.codex.permissions.scoped, false);
});

test('opencode linux args: run, --archived, --format json, optional model, the constant query last (prompt on stdin)', () => {
  assert.deepEqual(HARNESSES.opencode.command(noRun, 'linux').args, ['run', '--archived', '--format', 'json', QUERY]);
  const withModel = { ...noRun, model: 'p/m#high' };
  assert.deepEqual(HARNESSES.opencode.command(withModel, 'linux').args, ['run', '--archived', '--format', 'json', '-m', 'p/m#high', QUERY]);
});

test('opencode on win32 goes through cmd.exe (npm .cmd shim)', () => {
  const c = HARNESSES.opencode.command(noRun, 'win32');
  assert.equal(c.verbatim, true);
  assert.match(c.args.join(' '), /opencode run --archived/);
});

test('opencode usageLimit matches the free-limit text, not an unrelated error', () => {
  const text = 'Error: Free usage limit reached. Connect a provider to continue.';
  assert.deepEqual(HARNESSES.opencode.usageLimit(text), { resets: null });
  assert.equal(HARNESSES.opencode.usageLimit('TypeError: Cannot read properties of undefined'), null);
});

test('claude usage: the last result JSON object, direct token fields (fixture shape unverified)', () => {
  const text = [
    '{"type":"system","subtype":"init","session_id":"x"}',
    '{"type":"assistant","message":{"usage":{"input_tokens":999,"output_tokens":999}}}',
    '{"type":"result","subtype":"success","usage":{"input_tokens":12,"output_tokens":34,"cache_read_input_tokens":56,"cache_creation_input_tokens":7}}',
  ].join('\n');
  assert.deepEqual(HARNESSES.claude.usage(text), { input: 12, output: 34, cacheRead: 56 });
  assert.equal(HARNESSES.claude.usage('plain text\n'), null);
  assert.equal(HARNESSES.claude.usage('{"type":"result"}'), null, 'no usage object');
  assert.equal(HARNESSES.claude.usage(''), null);
});

test('opencode usage: sums part.tokens over every step event, output includes reasoning (fixture shape unverified)', () => {
  const text = [
    '{"type":"step_start","sessionID":"ses_x"}',
    '{"type":"step_finish","sessionID":"ses_x","part":{"type":"step-finish","tokens":{"input":10,"output":2,"reasoning":1,"cache":{"write":3,"read":4}}}}',
    '{"type":"text","sessionID":"ses_x","part":{"type":"text","text":"hi"}}',
    '{"type":"step_finish","sessionID":"ses_x","part":{"type":"step-finish","tokens":{"input":5,"output":1,"reasoning":0,"cache":{"write":0,"read":6}}}}',
  ].join('\n');
  assert.deepEqual(HARNESSES.opencode.usage(text), { input: 15, output: 4, cacheRead: 10 });
  assert.equal(HARNESSES.opencode.usage('{"type":"text","part":{"type":"text","text":"hi"}}'), null);
  assert.equal(HARNESSES.opencode.usage('Error: Free usage limit reached.'), null);
});

test('claude logLine: keeps the result text, drops the other JSON events, passes plain text', () => {
  assert.equal(HARNESSES.claude.logLine('{"type":"result","subtype":"success","result":"agent done"}'), 'agent done');
  assert.equal(HARNESSES.claude.logLine('{"type":"system","subtype":"init","session_id":"x"}'), null);
  assert.equal(HARNESSES.claude.logLine('plain warning'), 'plain warning');
  assert.equal(HARNESSES.claude.logLine(''), null);
});

test('inlineSkill: only codex carries the skill text; opencode reads SKILL.md by path', () => {
  assert.equal(HARNESSES.codex.inlineSkill, true);
  assert.ok(!HARNESSES.opencode.inlineSkill);
  assert.ok(!HARNESSES.claude.inlineSkill && !HARNESSES.gemini.inlineSkill);
});

test('harnessCommand passes the model through for opencode', () => {
  const c = harnessCommand('opencode', { model: 'p/m#high', docs: false }, 'linux');
  assert.deepEqual(c.args, ['run', '--archived', '--format', 'json', '-m', 'p/m#high', QUERY]);
});

test('childEnv: drops JIRA_*, keeps PATH and harness auth variables, then merges extra', () => {
  const src = { PATH: '/usr/bin', JIRA_TOKEN: 'x', JIRA_EMAIL: 'a@b', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 'o', AWS_SESSION_TOKEN: 'a', MY_KEY: 'keep-me' };
  const env = childEnv({ WM_EXTRA: '1' }, src);
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.ANTHROPIC_API_KEY, 'k');
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, 'o');
  assert.equal(env.AWS_SESSION_TOKEN, 'a');
  assert.equal(env.MY_KEY, 'keep-me');
  assert.equal(env.WM_EXTRA, '1');
  assert.equal('JIRA_TOKEN' in env, false);
  assert.equal('JIRA_EMAIL' in env, false);
  assert.equal('JIRA_TOKEN' in childEnv(undefined, src), false, 'extra may be missing');
});

test('JIRA_SYNC_SKILL_DIR: gemini --include-directories before -p; claude --add-dir before --allowedTools; no dirs -> neither flag', () => {
  const g = harnessCommand('gemini', { sync: true, tools: [], dirs: ['/s/jira'] }, 'linux').args;
  assert.equal(g[g.indexOf('--include-directories') + 1], '/s/jira');
  assert.ok(g.indexOf('--include-directories') < g.indexOf('-p'));
  const c = harnessCommand('claude', { sync: true, tools: ['Bash(foo)'], dirs: ['/s/jira'] }, 'linux').args;
  assert.equal(c[c.indexOf('--add-dir') + 1], '/s/jira');
  assert.ok(c.indexOf('--add-dir') < c.indexOf('--allowedTools'));
  const none = harnessCommand('claude', { sync: true, tools: [] }, 'linux').args;
  assert.ok(!none.includes('--add-dir'));
  assert.ok(!harnessCommand('gemini', { sync: true, tools: [] }, 'linux').args.includes('--include-directories'));
  assert.ok(!harnessCommand('gemini', { sync: true, tools: [], dirs: [] }, 'linux').args.includes('--include-directories'));
});
