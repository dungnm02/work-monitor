'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { slugify, suggestAction, harnessCommand, createRunner, buildPrompt, usageLimit, ACTIONS } = require('../lib/runner');

const SKILLS = path.join(__dirname, '..', '..', '.agents', 'skills');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function tempRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-run-'));
  const repo = path.join(root, 'fe-app');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'app.js'), 'console.log(1)\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  return { root, repo };
}

// Fake harness: saves the prompt it got on stdin and writes a skill status line, like a real agent would.
const FAKE = `
const fs=require('fs');let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{
  const key=/Task key: (\\S+)/.exec(d)[1];
  fs.mkdirSync('.agent-work/'+key,{recursive:true});
  fs.writeFileSync('.agent-work/'+key+'/prompt.txt',d);
  if(process.env.FAKE_FAIL){process.exit(3)}
  if(process.env.FAKE_LIMIT_STATUS){fs.appendFileSync('.agent-work/'+key+'/status.jsonl',JSON.stringify({skill:'x',status:'blocked',step:'P5'})+'\\n')}
  if(process.env.FAKE_LIMIT){console.error("You've hit your 5-hour limit · resets 2:30am (Asia/Ho_Chi_Minh)");process.exit(1)}
  fs.appendFileSync('.agent-work/'+key+'/status.jsonl',JSON.stringify({skill:'x',status:'needs-human',step:'P5'})+'\\n');
  console.log('fake agent done');
});`;
const fakeCommand = () => ({ cmd: process.execPath, args: ['-e', FAKE] });

function setup() {
  const { root, repo } = tempRepo();
  const events = [];
  let resolveEnd;
  const ended = new Promise((r) => { resolveEnd = r; });
  const runner = createRunner({
    config: { repo, base: 'main', worktreeRoot: path.join(root, 'wt'), harness: 'gemini', reviewHarness: 'claude', skillsDir: SKILLS, jiraBase: 'https://site.atlassian.net' },
    appendEvent: (ev) => { events.push(ev); if (ev.event === 'run-end') resolveEnd(ev); },
    commandFor: fakeCommand,
  });
  return { root, repo, events, ended, runner };
}

test('slugify strips Vietnamese diacritics', () => {
  assert.equal(slugify('Màn hình đăng nhập bằng SSO'), 'man-hinh-dang-nhap-bang-sso');
  assert.equal(slugify('Đơn hàng!!'), 'don-hang');
});

test('suggested action follows step + skill + first word of mode', () => {
  const rows = [
    [{ column: 'todo' }, 'analyze'],
    [{ step: 'P2', skill: 'requirement-analyzer', mode: 'analyze' }, 'options'],
    [{ step: 'P2', skill: 'requirement-analyzer', mode: 'check-answers' }, 'options'],
    [{ step: 'P2', skill: 'requirement-analyzer', mode: 'analyze', size: 'S' }, 'plan-full'],
    [{ step: 'P2', skill: 'requirement-analyzer', mode: 'check-answers', size: 'S' }, 'plan-full'],
    [{ step: 'P2', skill: 'requirement-analyzer', mode: 'analyze', size: 'M' }, 'options'],
    [{ step: 'P2', skill: 'requirement-analyzer', mode: 'analyze', size: 's' }, 'options'],
    [{ step: 'P3', skill: 'solution-designer', mode: 'options', size: 'S' }, 'design'],
    [{ step: 'P3', skill: 'solution-designer', mode: 'options' }, 'design'],
    [{ step: 'P4', skill: 'design-reviewer', mode: 'pre-check' }, 'plan-ui'],
    [{ step: 'P4', skill: 'solution-designer', mode: 'write' }, 'design-check'],
    [{ step: 'P4' }, 'design-check'],
    [{ step: 'P5', skill: 'plan-writer', mode: 'write (scope ui)' }, 'plan-critique'],
    [{ step: 'P5', skill: 'plan-writer', mode: 'critique' }, 'implement'],
    [{ step: 'P5', skill: 'plan-writer', mode: 'weird' }, 'plan-critique'],
    [{ step: 'P7', skill: 'plan-writer', mode: 'critique' }, 'implement'],
    [{ step: 'P7', skill: 'plan-writer', mode: 'write' }, 'plan-critique'],
    [{ step: 'P6' }, 'plan-full'],
    [{ step: 'P8', skill: 'code-reviewer', mode: 'self' }, 'fix'],
    [{ step: 'P8', skill: 'code-reviewer', mode: 'self', findings: { blocker: 0, major: 0, minor: 0, nit: 0 } }, 'test-checklist'],
    [{ step: 'P8', skill: 'code-reviewer', mode: 'self', findings: { blocker: 0, major: 0, minor: 0, nit: 3 } }, 'test-checklist'],
    [{ step: 'P8', skill: 'code-reviewer', mode: 'self', findings: { blocker: 0, major: 0, minor: 1, nit: 0 } }, 'fix'],
    [{ step: 'P8', skill: 'code-reviewer', mode: 'self', findings: { blocker: 1, major: 0, minor: 0, nit: 0 } }, 'fix'],
    [{ step: 'P8', skill: 'code-reviewer', mode: 'self', findings: { nit: 0 } }, 'fix'],
    [{ step: 'P8', skill: 'code-reviewer', mode: 'self', findings: { blocker: '0', major: 0, minor: 0 } }, 'fix'],
    [{ step: 'P8', skill: 'code-implementer', mode: 'implement', findings: { blocker: 0, major: 0, minor: 0, nit: 0 } }, 'self-review'],
    [{ step: 'P8', skill: 'code-reviewer', mode: 'pr', findings: { blocker: 0, major: 0, minor: 0, nit: 0 } }, 'self-review'],
    [{ step: 'P8', skill: 'code-implementer', mode: 'fix (self-review round)' }, 'self-review'],
    [{ step: 'P8', skill: 'code-implementer', mode: 'implement' }, 'self-review'],
    [{ step: 'P9' }, 'test-checklist'],
    [{ step: 'P10' }, 'test-checklist'],
  ];
  for (const [card, want] of rows) {
    const got = suggestAction({ column: 'you', ...card });
    assert.equal(got, want, JSON.stringify(card));
    assert.ok(ACTIONS[got], `${got} is a whitelisted action`);
  }
  assert.equal(suggestAction({ column: 'doing', step: null }), null);
  // Fast lane only changes ▶; the design steps stay in the ⋯ menu (it lists ACTIONS).
  assert.ok(ACTIONS.options && ACTIONS.design && ACTIONS['design-check']);
});

test('new actions: review ones go to the review harness, fix may run npm run verify', () => {
  assert.deepEqual(harnessCommand('claude', ACTIONS.fix).args.slice(-2), ['--allowedTools', 'Bash(npm run verify)']);
  assert.equal(ACTIONS['design-check'].review, true);
  assert.equal(ACTIONS['plan-critique'].review, true);
  assert.ok(!ACTIONS.fix.review);
});

test('plan-critique runs on the review harness with the critique input', async () => {
  const { runner, ended } = setup();
  const info = runner.start({ key: 'ABC-105', title: 'x', action: 'plan-critique' });
  assert.equal(info.harness, 'claude');
  await ended;
  const prompt = fs.readFileSync(path.join(info.dir, '.agent-work', 'ABC-105', 'prompt.txt'), 'utf8');
  assert.match(prompt, /Skill input: ABC-105 mode=critique/);
  assert.match(prompt, /name: plan-writer/);
});

test('harness commands: constants only, gemini quoted for cmd.exe on Windows', () => {
  const c = harnessCommand('claude', ACTIONS.implement);
  assert.deepEqual(c.args.slice(-2), ['--allowedTools', 'Bash(npm run verify)']);
  assert.deepEqual(harnessCommand('claude', ACTIONS.analyze).args.slice(4), ['--allowedTools', 'mcp__atlassian__getJiraIssue', 'mcp__atlassian__getConfluenceContent', 'mcp__atlassian__searchConfluence', 'mcp__atlassian__getAccessibleAtlassianResources', 'mcp__atlassian__listJiraIssueComments']);
  const g = harnessCommand('gemini', ACTIONS.analyze, 'win32');
  assert.equal(g.verbatim, true);
  assert.equal(g.env.GEMINI_CLI_TRUST_WORKSPACE, 'true');
  assert.equal(g.args[3], '"gemini --approval-mode auto_edit -p "Follow the instructions given on stdin exactly.""');
  assert.deepEqual(harnessCommand('gemini', ACTIONS.analyze, 'linux').args, ['--approval-mode', 'auto_edit', '-p', 'Follow the instructions given on stdin exactly.']);
  assert.throws(() => harnessCommand('cursor', ACTIONS.analyze), /không hỗ trợ/);
});

test('prompt carries the Jira site + issue URL only for doc-reading actions with a valid base', () => {
  const p = (action, jiraBase) => buildPrompt({ skillText: 'S', skillDir: '/s', action, key: 'ABC-1', title: 't', base: 'main', jiraBase });
  const analyze = p(ACTIONS.analyze, 'https://site.atlassian.net/');
  assert.match(analyze, /^Jira site \(use as cloudId\): site\.atlassian\.net$/m);
  assert.match(analyze, /^Jira issue: https:\/\/site\.atlassian\.net\/browse\/ABC-1$/m);
  assert.doesNotMatch(p(ACTIONS.analyze, null), /Jira site/);
  assert.doesNotMatch(p(ACTIONS['plan-full'], 'https://site.atlassian.net'), /Jira site/);
  assert.doesNotMatch(p(ACTIONS.analyze, 'not a url'), /Jira/);
});

test('run creates a task worktree + branch, passes the skill via stdin, emits start/end with status', async () => {
  const { root, repo, events, ended, runner } = setup();
  const info = runner.start({ key: 'ABC-101', title: 'Màn hình đăng nhập', action: 'analyze', note: 'BA doc: https://wiki/x' });
  assert.equal(info.dir, path.join(root, 'wt', 'ABC-101'));
  assert.equal(runner.isRunning('ABC-101'), true);
  const end = await ended;
  assert.equal(git(info.dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feature/ABC-101-man-hinh-dang-nhap');
  assert.equal(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'main repo untouched');
  const prompt = fs.readFileSync(path.join(info.dir, '.agent-work', 'ABC-101', 'prompt.txt'), 'utf8');
  assert.match(prompt, /Skill input: ABC-101 mode=analyze/);
  assert.match(prompt, /BA doc: https:\/\/wiki\/x/);
  assert.match(prompt, /Jira site \(use as cloudId\): site\.atlassian\.net/, 'start threads config.jiraBase');
  assert.match(prompt, /name: requirement-analyzer/, 'SKILL.md content is inlined');
  assert.deepEqual(events.map((e) => e.event), ['run-start', 'run-end']);
  assert.equal(events[0].harness, 'gemini');
  assert.equal(end.exitCode, 0);
  assert.equal(end.status.step, 'P5');
  assert.match(runner.logTail('ABC-101'), /fake agent done/);
  assert.equal(runner.isRunning('ABC-101'), false);
});

test('log fallback: newest *.log on disk after a restart, read only, no traversal', () => {
  const { root, runner } = setup(); // never started -> lastLog empty, like after a restart
  const runs = path.join(root, '.agent-work', 'ABC-201', 'runs');
  fs.mkdirSync(path.join(runs, 'x.log'), { recursive: true });
  fs.writeFileSync(path.join(runs, '2026-01-01T00-00-00-000Z-analyze.log'), 'old');
  fs.writeFileSync(path.join(runs, '2026-01-02T00-00-00-000Z-plan-full.log'), 'new');
  fs.writeFileSync(path.join(runs, 'notes.txt'), 'nope');
  assert.equal(runner.hasLog('ABC-201', root), true);
  assert.equal(runner.logTail('ABC-201', root), 'new');
  assert.equal(runner.hasLog('ABC-201'), false);
  assert.equal(runner.logTail('ABC-201'), null);
  assert.equal(runner.hasLog('ABC-202', root), false);
  assert.equal(fs.existsSync(path.join(root, '.agent-work', 'ABC-202')), false, 'read only');
  assert.equal(runner.hasLog('../ABC-201', root), false);
  assert.equal(runner.hasLog('abc-201', root), false);
});

test('second run reuses the worktree; self-review writes diff.patch and uses the review harness', async () => {
  const { events, runner, root } = setup();
  runner.start({ key: 'ABC-102', title: 'Filter', action: 'analyze' });
  await new Promise((r) => { const t = setInterval(() => { if (!runner.isRunning('ABC-102')) { clearInterval(t); r(); } }, 50); });
  const dir = path.join(root, 'wt', 'ABC-102');
  fs.writeFileSync(path.join(dir, 'app.js'), 'console.log(2)\n');
  const info = runner.start({ key: 'ABC-102', title: 'Filter', action: 'self-review' });
  assert.equal(info.dir, dir);
  assert.equal(info.harness, 'claude');
  assert.match(fs.readFileSync(path.join(dir, '.agent-work', 'ABC-102', 'diff.patch'), 'utf8'), /console\.log\(2\)/);
  await new Promise((r) => { const t = setInterval(() => { if (!runner.isRunning('ABC-102')) { clearInterval(t); r(); } }, 50); });
  assert.equal(events.filter((e) => e.event === 'run-end').length, 2);
});

test('main repo already on the task branch is used directly', async () => {
  const { repo, runner, ended } = setup();
  git(repo, 'switch', '-q', '-c', 'feature/ABC-103-x');
  assert.equal(runner.start({ key: 'ABC-103', title: 'x', action: 'plan-ui' }).dir, repo);
  await ended;
});

test('rejects bad keys, unknown actions and concurrent runs; failed agent ends without status', async () => {
  const { runner, ended } = setup();
  assert.throws(() => runner.start({ key: 'abc; rm -rf /', title: 'x', action: 'analyze' }), /không hợp lệ/);
  assert.throws(() => runner.start({ key: 'ABC-104', title: 'x', action: 'push-to-prod' }), /danh sách cho phép/);
  process.env.FAKE_FAIL = '1';
  try {
    runner.start({ key: 'ABC-104', title: 'x', action: 'analyze' });
    assert.throws(() => runner.start({ key: 'ABC-104', title: 'x', action: 'analyze' }), /đang có agent chạy/);
    const end = await ended;
    assert.equal(end.exitCode, 3);
    assert.equal(end.status, undefined);
    assert.equal(end.limit, undefined, 'plain failure is not a usage limit');
  } finally {
    delete process.env.FAKE_FAIL;
  }
});

test('usageLimit matches Claude / Gemini limit text, not plain errors', () => {
  assert.deepEqual(usageLimit("You've hit your 5-hour limit · resets 2:30am (Asia/Ho_Chi_Minh)"), { resets: '2:30am (Asia/Ho_Chi_Minh)' });
  assert.deepEqual(usageLimit('log\nYou’ve hit your 5-hour limit · resets 2:30am (Asia/Ho_Chi_Minh)\n'), { resets: '2:30am (Asia/Ho_Chi_Minh)' });
  assert.deepEqual(usageLimit('You’ve hit your weekly limit'), { resets: null });
  for (const s of ['429 Too Many Requests', 'RESOURCE_EXHAUSTED', 'Quota exceeded']) {
    assert.deepEqual(usageLimit(s, 'gemini'), { resets: null }, s);
    assert.equal(usageLimit(s, 'claude'), null, `claude: ${s} is not a limit`);
  }
  assert.equal(usageLimit('TypeError: x is undefined', 'gemini'), null);
});

test('a real status line wins over limit text', async () => {
  const { runner, ended } = setup();
  process.env.FAKE_LIMIT = '1';
  process.env.FAKE_LIMIT_STATUS = '1';
  try {
    runner.start({ key: 'ABC-107', title: 'x', action: 'analyze' });
    const end = await ended;
    assert.equal(end.exitCode, 1);
    assert.equal(end.limit, undefined);
    assert.equal(end.status.status, 'blocked');
  } finally {
    delete process.env.FAKE_LIMIT;
    delete process.env.FAKE_LIMIT_STATUS;
  }
});

test('agent that exits on a usage limit -> run-end carries the reset text', async () => {
  const { runner, ended } = setup();
  process.env.FAKE_LIMIT = '1';
  try {
    runner.start({ key: 'ABC-106', title: 'x', action: 'analyze' });
    const end = await ended;
    assert.equal(end.exitCode, 1);
    assert.deepEqual(end.limit, { resets: '2:30am (Asia/Ho_Chi_Minh)' });
    assert.equal(end.status, undefined);
  } finally {
    delete process.env.FAKE_LIMIT;
  }
});

test('config: Claude Code by default, review reuses the main harness unless set', () => {
  const { runnerConfigFromEnv } = require('../lib/runner');
  assert.equal(runnerConfigFromEnv({}), null, 'runner off without RUNNER_REPO');
  const home = runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app' });
  assert.deepEqual([home.harness, home.reviewHarness], ['claude', 'claude']);
  const work = runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app', RUNNER_HARNESS: 'gemini' });
  assert.deepEqual([work.harness, work.reviewHarness], ['gemini', 'gemini']);
  assert.equal(runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app', RUNNER_HARNESS: 'gemini', RUNNER_REVIEW_HARNESS: 'claude' }).reviewHarness, 'claude');
  assert.equal(home.jiraBase, null);
  assert.equal(runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app', JIRA_BASE_URL: 'https://x.atlassian.net' }).jiraBase, 'https://x.atlassian.net');
});
