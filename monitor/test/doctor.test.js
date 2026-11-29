'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runChecks } = require('../doctor');

// Fake deps: everything present and working. Tests override only what they need.
const okDeps = (over = {}) => ({
  nodeVersion: 'v22.21.1',
  exists: () => true,
  readFile: () => 'claude-hook.js',
  run: () => ({ ok: true, out: '2.1.0 (Claude Code)\nmore\n' }),
  adapterFromEnv: () => ({ name: 'rest', getSprint: async () => ({ sprint: { name: 'S1' }, issues: [{}] }) }),
  homedir: '/home/u',
  ...over,
});
const find = (checks, name) => checks.find((c) => c.name === name);

test('rest adapter that throws on build -> Jira fail', async () => {
  const checks = await runChecks({ JIRA_ADAPTER: 'rest' }, okDeps({
    adapterFromEnv: () => { throw new Error('Thiếu biến môi trường JIRA_TOKEN'); },
  }));
  const jira = find(checks, 'Jira');
  assert.equal(jira.level, 'fail');
  assert.match(jira.detail, /JIRA_TOKEN/);
});

test('mock adapter with a sprint -> Jira warn, detail names the sprint', async () => {
  const checks = await runChecks({}, okDeps({
    adapterFromEnv: () => ({ name: 'mock', getSprint: async () => ({ sprint: { name: 'S1' }, issues: [{}] }) }),
  }));
  const jira = find(checks, 'Jira');
  assert.equal(jira.level, 'warn');
  assert.match(jira.detail, /S1/);
});

test('no RUNNER_REPO -> Runner warn, no Skills or Harness checks', async () => {
  const checks = await runChecks({}, okDeps());
  assert.equal(find(checks, 'Runner').level, 'warn');
  assert.equal(find(checks, 'Skills'), undefined);
  assert.equal(checks.some((c) => c.name.startsWith('Harness')), false);
});

test('claude --version fails -> Harness claude fail', async () => {
  const checks = await runChecks({ RUNNER_REPO: '/repo' }, okDeps({
    run: (cmd) => (cmd === 'claude --version' ? { ok: false, out: '' } : { ok: true, out: 'ok\n' }),
  }));
  assert.equal(find(checks, 'Harness claude').level, 'fail');
});

test('everything fine with a rest adapter -> no fail', async () => {
  const checks = await runChecks({ JIRA_ADAPTER: 'rest', RUNNER_REPO: '/repo', WORK_MONITOR_PROFILE: 'home' }, okDeps());
  assert.equal(checks.some((c) => c.level === 'fail'), false);
  assert.equal(find(checks, 'Jira').level, 'ok');
});

test('Node v20 -> Node fail', async () => {
  const checks = await runChecks({}, okDeps({ nodeVersion: 'v20.1.0' }));
  assert.equal(find(checks, 'Node').level, 'fail');
});
