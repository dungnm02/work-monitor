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
  readDecls: () => ({}),
  webBuild: () => 'ok',
  ...over,
});
const find = (checks, name) => checks.find((c) => c.name === name);

test('rest adapter that throws on build -> Jira fail', async () => {
  const checks = await runChecks({ TRACKER: 'rest' }, okDeps({
    adapterFromEnv: () => { throw new Error('Thiếu biến môi trường JIRA_TOKEN'); },
  }));
  const jira = find(checks, 'Jira');
  assert.equal(jira.level, 'fail');
  assert.match(jira.detail, /JIRA_TOKEN/);
});

test('script adapter whose sprint command fails -> Jira fail, fix names JIRA_SCRIPT_SPRINT', async () => {
  // Real adapterFromEnv: no JIRA_SCRIPT_SPRINT set, so getSprint rejects.
  const checks = await runChecks({ TRACKER: 'script' }, okDeps({
    adapterFromEnv: require('../server/src/jira/index.ts').adapterFromEnv,
  }));
  const jira = find(checks, 'Jira');
  assert.equal(jira.level, 'fail');
  assert.match(jira.fix, /JIRA_SCRIPT_SPRINT/);
});

test('mock adapter with a sprint -> Jira warn, detail names the sprint', async () => {
  const checks = await runChecks({}, okDeps({
    adapterFromEnv: () => ({ name: 'mock', getSprint: async () => ({ sprint: { name: 'S1' }, issues: [{}] }) }),
  }));
  const jira = find(checks, 'Jira');
  assert.equal(jira.level, 'warn');
  assert.match(jira.detail, /S1/);
});

test('gemini-only machine: Hook gemini warn (no harness-hook.js), Hook claude ok via legacy claude-hook.js', async () => {
  const checks = await runChecks({ RUNNER_HARNESS: 'gemini' }, okDeps());
  assert.equal(find(checks, 'Hook gemini').level, 'warn');
  assert.match(find(checks, 'Hook gemini').fix, /install-hooks\.js gemini/);
  assert.equal(find(checks, 'Hook claude').level, 'ok');
  assert.equal(find(checks, 'Hook Gemini'), undefined);
});

test('settings with harness-hook.js -> Hook gemini ok', async () => {
  const checks = await runChecks({ RUNNER_HARNESS: 'gemini' }, okDeps({ readFile: () => 'node "harness-hook.js" gemini' }));
  assert.equal(find(checks, 'Hook gemini').level, 'ok');
});

test('no settings file -> Hook claude warn with the install fix', async () => {
  const checks = await runChecks({}, okDeps({ readFile: () => { throw new Error('ENOENT'); } }));
  const hook = find(checks, 'Hook claude');
  assert.equal(hook.level, 'warn');
  assert.equal(hook.fix, 'node monitor/install-hooks.js claude');
});

test('origin readable without a prompt -> Git remote ok, asked with GIT_TERMINAL_PROMPT=0', async () => {
  let promptEnv;
  const checks = await runChecks({ RUNNER_REPO: '/repo' }, okDeps({
    run: (cmd, env) => {
      if (cmd.includes('ls-remote')) promptEnv = env;
      return { ok: true, out: 'ok\n' };
    },
  }));
  assert.equal(find(checks, 'Git remote').level, 'ok');
  assert.equal(promptEnv?.GIT_TERMINAL_PROMPT, '0');
});

test('origin needs a credential prompt -> Git remote warn with the gh setup-git fix', async () => {
  const checks = await runChecks({ RUNNER_REPO: '/repo' }, okDeps({
    run: (cmd) => (cmd.includes('ls-remote') ? { ok: false, out: '' } : { ok: true, out: 'ok\n' }),
  }));
  const remote = find(checks, 'Git remote');
  assert.equal(remote.level, 'warn');
  assert.match(remote.fix, /gh auth setup-git/);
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

test('unknown RUNNER_REVIEW_HARNESS -> Harness fail naming the supported names', async () => {
  const checks = await runChecks({ RUNNER_REPO: '/repo', RUNNER_REVIEW_HARNESS: 'nope' }, okDeps());
  const h = find(checks, 'Harness nope');
  assert.equal(h.level, 'fail');
  assert.match(h.detail, /claude \| gemini \| codex \| opencode/);
});

test('everything fine with a rest adapter -> no fail', async () => {
  const checks = await runChecks({ TRACKER: 'rest', RUNNER_REPO: '/repo', WORK_MONITOR_PROFILE: 'home' }, okDeps());
  assert.equal(checks.some((c) => c.level === 'fail'), false);
  assert.equal(find(checks, 'Jira').level, 'ok');
});

test('transition status names are shown for rest and agent, custom lists included', async () => {
  const defaults = find(await runChecks({ TRACKER: 'rest' }, okDeps()), 'Trạng thái đích');
  assert.equal(defaults.level, 'ok');
  assert.match(defaults.detail, /done: Done · in progress: In Progress/);
  const custom = find(await runChecks({ TRACKER: 'agent', JIRA_DONE_STATUSES: 'Closed,Done' }, okDeps()), 'Trạng thái đích');
  assert.match(custom.detail, /done: Closed,Done/);
  assert.equal(find(await runChecks({}, okDeps()), 'Trạng thái đích'), undefined, 'mock picks no status');
});

test('Node v20 -> Node fail', async () => {
  const checks = await runChecks({}, okDeps({ nodeVersion: 'v20.1.0' }));
  assert.equal(find(checks, 'Node').level, 'fail');
});

test('agent adapter with no sprint file yet -> Jira warn with the sync fix', async () => {
  const checks = await runChecks({ TRACKER: 'agent' }, okDeps({
    adapterFromEnv: () => ({ name: 'agent', getSprint: async () => { throw new Error('Chưa đồng bộ — bấm "Tải lại sprint"'); } }),
  }));
  const jira = find(checks, 'Jira');
  assert.equal(jira.level, 'warn');
  assert.match(jira.fix, /Tải lại sprint/);
});

test('opencode without a declaration -> Quyền opencode warn with the AGENT-SETUP fix', async () => {
  const checks = await runChecks({ RUNNER_HARNESS: 'opencode' }, okDeps());
  const perm = find(checks, 'Quyền opencode');
  assert.equal(perm.level, 'warn');
  assert.match(perm.fix, /AGENT-SETUP\.md \(bước 5b\)/);
  assert.equal(find(checks, 'Quyền claude'), undefined); // scoped harnesses get no permission line
});

test('opencode with a declaration -> Quyền opencode detail is the summary', async () => {
  const decl = { opencode: { checkedAt: '2026-11-29', shell: 'ask', edit: 'allow', verify: 'unknown', mcp: 'unknown' } };
  const checks = await runChecks({ RUNNER_HARNESS: 'opencode' }, okDeps({ readDecls: () => decl }));
  const perm = find(checks, 'Quyền opencode');
  assert.match(perm.detail, /shell ask/);
  assert.equal(perm.fix, '');
});

test('agent adapter: sync harness must be claude or gemini and answer --version', async () => {
  const bad = await runChecks({ TRACKER: 'agent', TRACKER_AGENT_HARNESS: 'cursor' }, okDeps());
  assert.equal(find(bad, 'Harness đồng bộ cursor').level, 'fail');
  const missing = await runChecks({ TRACKER: 'agent', TRACKER_AGENT_HARNESS: 'claude' }, okDeps({
    run: (cmd) => (cmd === 'claude --version' ? { ok: false, out: '' } : { ok: true, out: 'ok\n' }),
  }));
  assert.equal(find(missing, 'Harness đồng bộ claude').level, 'fail');
  const fine = await runChecks({ TRACKER: 'agent', TRACKER_AGENT_HARNESS: 'gemini' }, okDeps());
  assert.equal(find(fine, 'Harness đồng bộ gemini').level, 'ok');
});

test('renamed variables -> one Cấu hình failure and no crash', async () => {
  const checks = await runChecks({ JIRA_ADAPTER: 'rest', RUNNER_EDITOR: 'smerge' }, okDeps());
  const cfg = find(checks, 'Cấu hình');
  assert.equal(cfg.level, 'fail');
  assert.match(cfg.detail, /JIRA_ADAPTER → TRACKER/);
  assert.match(cfg.detail, /RUNNER_EDITOR → EDITOR_KIND=command \+ EDITOR_COMMAND/);
  assert.equal(find(checks, 'Jira'), undefined, 'later checks are skipped until the names are fixed');
});

test('Node v22.11 -> Node fail, detail names the 22.12 minimum', async () => {
  const checks = await runChecks({}, okDeps({ nodeVersion: 'v22.11.0' }));
  const node = find(checks, 'Node');
  assert.equal(node.level, 'fail');
  assert.match(node.detail, /22\.12/);
});

test('Node v22.12.0 -> Node ok', async () => {
  const checks = await runChecks({}, okDeps({ nodeVersion: 'v22.12.0' }));
  assert.equal(find(checks, 'Node').level, 'ok');
});

test('no node_modules -> Dependencies warn with the npm ci fix', async () => {
  const checks = await runChecks({}, okDeps({ exists: (p) => !p.endsWith('node_modules') }));
  const deps = find(checks, 'Dependencies');
  assert.equal(deps.level, 'warn');
  assert.equal(deps.fix, 'Chạy npm ci rồi npm run build ở thư mục gốc repo');
});

test('no web build -> Web build fail with the build fix', async () => {
  const checks = await runChecks({}, okDeps({ webBuild: () => 'missing' }));
  const web = find(checks, 'Web build');
  assert.equal(web.level, 'fail');
  assert.equal(web.detail, 'chưa build');
  assert.equal(web.fix, 'Chạy npm run build ở thư mục gốc repo');
});

test('web build older than the sources -> Web build warn', async () => {
  const checks = await runChecks({}, okDeps({ webBuild: () => 'stale' }));
  const web = find(checks, 'Web build');
  assert.equal(web.level, 'warn');
  assert.equal(web.detail, 'cũ hơn mã nguồn');
  assert.equal(web.fix, 'Chạy npm run build ở thư mục gốc repo');
});

test('no node_modules -> Web build warn with the npm ci fix', async () => {
  const checks = await runChecks({}, okDeps({ webBuild: () => 'no-deps' }));
  const web = find(checks, 'Web build');
  assert.equal(web.level, 'warn');
  assert.equal(web.fix, 'Chạy npm ci rồi npm run build ở thư mục gốc repo');
});

test('Web build check sits right after Dependencies and is ok for a fresh build', async () => {
  const checks = await runChecks({}, okDeps());
  const i = checks.findIndex((c) => c.name === 'Dependencies');
  assert.equal(checks[i + 1].name, 'Web build');
  assert.equal(checks[i + 1].level, 'ok');
});

test('mcp path: TRACKER=agent + TRACKER_AGENT_TOOLS checks the sync harness', async () => {
  const fine = await runChecks({ TRACKER: 'agent', TRACKER_AGENT_HARNESS: 'gemini', TRACKER_AGENT_TOOLS: 'mcp:atlassian' }, okDeps());
  assert.equal(find(fine, 'Harness đồng bộ gemini').level, 'ok');
});
