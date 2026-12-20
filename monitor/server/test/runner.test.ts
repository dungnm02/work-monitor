import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { slugify, suggestAction, reviewTarget, harnessCommand as commandForAgents, createRunner, buildPrompt, usageLimit, ACTIONS as RUNNER_ACTIONS, UUID_RE, worktrees, worktreeDiff, worktreeDiffAsync, ensureWorktree, copyLocalFiles, runnerConfigFromEnv } from '../src/runner/index.ts';
import type { CommandAction, CommandFor, HarnessCommand, RunnerConfig } from '../src/runner/index.ts';
import type { AgentTrackerAccess } from '../src/ports/issue-tracker.ts';
import type { SpawnSpec } from '../src/ports/agent-cli.ts';
import type { CodeHost, PullRequest, PullRequestComment } from '../src/ports/code-host.ts';
import type { DocSource } from '../src/ports/doc-source.ts';
import type { Action } from '../src/runner/actions.ts';
import type { Session } from '../src/runner/sessions.ts';
import { HARNESSES, QUERY } from '../../lib/harnesses/index.js';
import { createAgentClis } from '../src/services/agent-cli/index.ts';
import { commandEditor } from '../src/services/editor/command.ts';
import { writeContext } from '../src/context/task-context.ts';
import { gitCli } from '../src/services/vcs/git-cli.ts';

const VCS = gitCli();
const EDITOR = commandEditor('echo');
const { ensure: ensureRepo, commitAll } = VCS.history;
const AGENTS = createAgentClis();
const harnessCommand = (harness: string, action: CommandAction, platform: NodeJS.Platform = process.platform, session: Session | null = null): HarnessCommand => commandForAgents(AGENTS, harness, action, platform, session);

const SKILLS = path.join(import.meta.dirname, '..', '..', '..', '.agents', 'skills');
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

type ActionId = 'analyze' | 'options' | 'design' | 'plan' | 'implement' | 'test-checklist' | 'review';
// Every id the tests name exists in ACTIONS; the Record part only adds the undefined a plain lookup gives.
const ACTIONS = RUNNER_ACTIONS as Record<string, Action> & Record<ActionId, Action>;
// Runner events are JSON records (run-start, run-end, ...); the tests read their fields directly.
type RunEvent = Record<string, any>;

function tempRepo(): { root: string; repo: string } {
  // realpath: Windows os.tmpdir() may be an 8.3 short path (MANH~1.DUN); git reports the long one.
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wm-run-')));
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

interface SetupOptions {
  harness?: string;
  commandFor?: CommandFor;
  config?: Partial<RunnerConfig>;
  trackerAccess?: AgentTrackerAccess;
  codeHost?: CodeHost;
  docSource?: DocSource;
  typicalMsFor?: (action: string) => number | null;
}

function setup({ harness = 'gemini', commandFor = fakeCommand, config: extra = {}, trackerAccess, codeHost, docSource, typicalMsFor }: SetupOptions = {}) {
  const { root, repo } = tempRepo();
  const events: RunEvent[] = [];
  let resolveEnd: (ev: RunEvent) => void = () => {};
  const ended = new Promise<RunEvent>((r) => { resolveEnd = r; });
  const runner = createRunner({
    config: { repo, base: 'main', worktreeRoot: path.join(root, 'wt'), harness, reviewHarness: 'claude', skillsDir: SKILLS, ...extra } as RunnerConfig,
    agents: AGENTS,
    vcs: VCS,
    editor: EDITOR,
    appendEvent: (ev) => { events.push(ev); if (ev.event === 'run-end') resolveEnd(ev); },
    commandFor,
    ...(trackerAccess ? { trackerAccess } : {}),
    ...(codeHost ? { codeHost } : {}),
    ...(docSource ? { docSource } : {}),
    ...(typicalMsFor ? { typicalMsFor } : {}),
  });
  return { root, repo, events, ended, runner };
}

// Session fake: argv = [behavior, 'new' | 'resume' | 'none', id]. Gets the id from its args, never from sessions.json.
const SESS_FAKE = `
const [, behavior, mode, id] = process.argv;
process.stdin.resume();
process.stdin.on('end', () => {
  const nf = (i) => 'No conversation found with session ID: ' + i;
  if (behavior === 'notfound' && mode === 'resume') { console.log(nf(id)); process.exit(1); }
  if (behavior === 'notfound-sleep') { if (mode === 'resume') { console.log(nf(id)); process.exit(1); } setTimeout(() => {}, 30000); return; }
  if (behavior === 'other') { console.log('boom'); process.exit(1); }
  if (behavior === 'midline') { console.log('x ' + nf(id)); process.exit(1); }
  if (behavior === 'otherid') { console.log(nf('11111111-1111-1111-1111-111111111111')); process.exit(1); }
  console.log('ok ' + mode);
});`;
function sessionSetup(behavior = 'ok', harness = 'claude') {
  const calls: (Session | null)[] = [];
  const commandFor: CommandFor = (h, action, platform, s) => {
    calls.push(s);
    return { cmd: process.execPath, args: ['-e', SESS_FAKE, behavior, s ? (s.resume ? 'resume' : 'new') : 'none', s ? s.id : '-'] };
  };
  const ctx = setup({ harness, commandFor });
  // dir = repo when the main repo is on the task branch, so sessions.json can be written before the first run.
  git(ctx.repo, 'switch', '-q', '-c', 'feature/ABC-301-x');
  const work = path.join(ctx.repo, '.agent-work', 'ABC-301');
  const file = path.join(work, 'sessions.json');
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const write = (obj: unknown) => { fs.mkdirSync(work, { recursive: true }); fs.writeFileSync(file, typeof obj === 'string' ? obj : JSON.stringify(obj)); };
  const run = async (action: string, session?: string, target?: string) => {
    const n = ctx.events.filter((e) => e.event === 'run-end').length;
    const info = await ctx.runner.start({ key: 'ABC-301', title: 'x', action, session, target });
    while (ctx.events.filter((e) => e.event === 'run-end').length === n) await new Promise((r) => setTimeout(r, 30));
    let log = '';
    for (let i = 0; i < 50 && !/\[runner\] exit/.test(log); i++) { log = fs.readFileSync(info.log, 'utf8'); await new Promise((r) => setTimeout(r, 20)); } // log stream flushes after run-end
    return { info, end: ctx.events.filter((e) => e.event === 'run-end').at(-1)!, log };
  };
  return { ...ctx, calls, file, read, write, run };
}
const ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SES_ID = 'ses_TEST1234abcd';

test('slugify strips Vietnamese diacritics', () => {
  assert.equal(slugify('Màn hình đăng nhập bằng SSO'), 'man-hinh-dang-nhap-bang-sso');
  assert.equal(slugify('Đơn hàng!!'), 'don-hang');
});

test('start: description warnings are the first lines of the run log', async () => {
  const ctx = setup();
  const warning = '⚠ ABC-301 Phân tích: thiếu BA';
  const info = await ctx.runner.start({ key: 'ABC-301', title: 'x', action: 'analyze', warnings: [warning] });
  await ctx.ended;
  let first = '';
  for (let i = 0; i < 50 && first !== warning; i++) {
    try { first = fs.readFileSync(info.log, 'utf8').split('\n')[0] ?? ''; } catch { first = ''; }
    if (first !== warning) await sleep(20);
  }
  assert.equal(first, warning);
});

test('suggested action: lean rules per step, writer skill and reviewer target', () => {
  const clean = { blocker: 0, major: 0, minor: 0, nit: 0 };
  const rows: [object, string][] = [
    [{ column: 'todo' }, 'analyze'],
    [{ step: 'P2', skill: 'requirement-analyzer', mode: 'analyze' }, 'options'],
    [{ step: 'P2', skill: 'requirement-analyzer', mode: 'analyze', size: 'S' }, 'plan'],
    [{ step: 'P2', skill: 'requirement-analyzer', mode: 'analyze', size: 'M' }, 'options'],
    [{ step: 'P3', skill: 'solution-designer', mode: 'options' }, 'design'],
    [{ step: 'P4', skill: 'solution-designer', mode: 'write' }, 'review'],
    [{ step: 'P7', skill: 'plan-writer', mode: 'write' }, 'review'],
    [{ step: 'P8', skill: 'code-implementer', mode: 'implement', findings: clean }, 'review'],
    [{ step: 'P9' }, 'test-checklist'],
    [{ step: 'P10' }, 'test-checklist'],
    // Reviewer verdict: clean -> the next step; findings -> the action that fixes them.
    [{ step: 'P4', skill: 'reviewer', target: 'design', findings: { blocker: 0, major: 0, minor: 2, nit: 1 } }, 'plan'],
    [{ step: 'P4', skill: 'reviewer', target: 'design', findings: { blocker: 1, major: 0, minor: 0, nit: 0 } }, 'design'],
    [{ step: 'P4', skill: 'reviewer', target: 'design', findings: { blocker: 0, major: 1, minor: 0, nit: 0 } }, 'design'],
    [{ step: 'P4', skill: 'reviewer', target: 'design' }, 'design'],
    [{ step: 'P7', skill: 'reviewer', target: 'plan', findings: { blocker: 0, major: 0, minor: 3, nit: 0 } }, 'implement'],
    [{ step: 'P7', skill: 'reviewer', target: 'plan', findings: { blocker: 1, major: 0, minor: 0, nit: 0 } }, 'plan'],
    [{ step: 'P8', skill: 'reviewer', target: 'code', findings: clean }, 'test-checklist'],
    [{ step: 'P8', skill: 'reviewer', target: 'code', findings: { blocker: 0, major: 0, minor: 0, nit: 3 } }, 'test-checklist'],
    [{ step: 'P8', skill: 'reviewer', target: 'code', findings: { blocker: 0, major: 0, minor: 1, nit: 0 } }, 'implement'],
    [{ step: 'P8', skill: 'reviewer', target: 'code', findings: { blocker: 1, major: 0, minor: 0, nit: 0 } }, 'implement'],
    [{ step: 'P8', skill: 'reviewer', target: 'code', findings: { nit: 0 } }, 'implement'],
    [{ step: 'P8', skill: 'reviewer', target: 'code', findings: { blocker: '0', major: 0, minor: 0, nit: 0 } }, 'implement'],
  ];
  for (const [card, want] of rows) {
    const got = suggestAction({ column: 'you', ...card });
    assert.equal(got, want, JSON.stringify(card));
    assert.ok(got && ACTIONS[got], `${got} is a whitelisted action`);
  }
  for (const card of [{ step: 'P8', skill: 'reviewer', findings: clean }, { step: 'P8', skill: 'reviewer', target: 'weird', findings: clean }, { step: 'P1' }, { column: 'doing', step: null }]) {
    assert.equal(suggestAction({ column: 'you', ...card }), null, JSON.stringify(card));
  }
});

test('actions: exactly the seven lean actions, review runs on the review harness', () => {
  assert.deepEqual(Object.keys(ACTIONS), ['analyze', 'options', 'design', 'plan', 'implement', 'test-checklist', 'review']);
  assert.equal(ACTIONS.review.skill, 'reviewer');
  assert.equal(ACTIONS.review.review, true);
  assert.ok(!ACTIONS.implement.review);
});

test('inputs: the hand-off chain of docs/09 §2.3, review per target', () => {
  assert.deepEqual(ACTIONS.analyze.inputs, ['context/']);
  assert.deepEqual(ACTIONS.options.inputs, ['analysis.md']);
  assert.deepEqual(ACTIONS.design.inputs, ['analysis.md']);
  assert.deepEqual(ACTIONS.plan.inputs, ['design.md', 'analysis.md']);
  assert.deepEqual(ACTIONS.implement.inputs, ['PLAN.md']);
  assert.equal(ACTIONS['test-checklist'].inputs, undefined, 'not in the §2.3 table');
});

test('reviewTarget: the reviewer target, else the writer skill, else the phase', () => {
  const rows: [object, string][] = [
    [{ skill: 'reviewer', target: 'plan' }, 'plan'],
    [{ skill: 'reviewer', target: 'weird', phase: 'design' }, 'design'],
    [{ skill: 'solution-designer', mode: 'write' }, 'design'],
    [{ skill: 'plan-writer', mode: 'write' }, 'plan'],
    [{ skill: 'code-implementer', mode: 'implement' }, 'code'],
    [{ phase: 'design' }, 'design'],
    [{ phase: 'implement' }, 'code'],
    [{}, 'code'],
  ];
  for (const [card, want] of rows) assert.equal(reviewTarget(card), want, JSON.stringify(card));
});

test('review: the input names its target; diff.patch is written for code only', async () => {
  const { events, runner, root } = setup();
  const runEnds = () => events.filter((e) => e.event === 'run-end').length;
  const work = path.join(root, 'wt', 'ABC-108', '.agent-work', 'ABC-108');
  await runner.start({ key: 'ABC-108', title: 'x', action: 'review', target: 'design' });
  while (runEnds() < 1) await new Promise((r) => setTimeout(r, 20));
  assert.match(fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8'), /Skill input: ABC-108 mode=self target=design/);
  assert.equal(fs.existsSync(path.join(work, 'diff.patch')), false, 'design is a document: no diff');

  fs.writeFileSync(path.join(root, 'wt', 'ABC-108', 'app.js'), 'console.log(2)\n');
  await runner.start({ key: 'ABC-108', title: 'x', action: 'review', target: 'code' });
  while (runEnds() < 2) await new Promise((r) => setTimeout(r, 20));
  assert.match(fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8'), /Skill input: ABC-108 mode=self target=code/);
  assert.match(fs.readFileSync(path.join(work, 'diff.patch'), 'utf8'), /console\.log\(2\)/);

  await assert.rejects(runner.start({ key: 'ABC-108', title: 'x', action: 'review', target: 'analyze' }), /không hợp lệ/);
});

test('suggested action: a review card offers review, except the reviewer verdict at R1 and R3', () => {
  const rows: [object, string | null][] = [
    [{ type: 'review', column: 'todo', reviewKind: 'design' }, 'review'],
    [{ type: 'review', column: 'doing', reviewKind: 'code', skill: 'code-implementer', step: 'P8' }, 'review'],
    [{ type: 'review', column: 'doing', reviewKind: 'code', skill: 'reviewer', step: 'R2' }, 'review'],
    [{ type: 'review', column: 'doing', reviewKind: 'code', skill: 'reviewer', step: 'R1' }, null],
    [{ type: 'review', column: 'doing', reviewKind: 'code', skill: 'reviewer', step: 'R3' }, null],
  ];
  for (const [card, want] of rows) assert.equal(suggestAction(card), want, JSON.stringify(card));
});

// A bare origin with one PR branch; the main repo is back on main afterwards, the branch is not checked out there.
function withPrBranch(repo: string, root: string, branch: string): string {
  const origin = path.join(root, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', origin]);
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'switch', '-q', '-c', branch);
  fs.writeFileSync(path.join(repo, 'pr.js'), 'export {}\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'pr');
  const sha = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'push', '-q', 'origin', branch);
  git(repo, 'switch', '-q', 'main');
  return sha;
}

test('peer review: runs in the main repo with no worktree; the input names mode and target', async () => {
  const { repo, root, runner, ended } = setup();
  const info = await runner.start({ key: 'ABC-110', title: 'x', action: 'review', target: 'design', mode: 'peer' });
  await ended;
  assert.equal(info.dir, repo);
  assert.equal(worktrees(VCS, repo).has('ABC-110'), false);
  assert.equal(fs.existsSync(path.join(root, 'wt', 'ABC-110')), false);
  const work = path.join(repo, '.agent-work', 'ABC-110');
  assert.match(fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8'), /Skill input: ABC-110 mode=peer target=design/);
  assert.equal(fs.existsSync(path.join(work, 'diff.patch')), false, 'design is a document: no diff, no branch needed');
});

// A fake DocSource: canRead answers the test's flag, getPage returns the page or rejects with the given message.
function fakeDocSource(opts: { canRead?: boolean; page?: { title: string | null; markdown: string }; error?: string }): DocSource {
  return {
    kind: 'confluence-rest',
    canRead: () => opts.canRead ?? true,
    getPage: async () => {
      if (opts.error) throw new Error(opts.error);
      return opts.page ?? { title: null, markdown: '' };
    },
  };
}

const DESIGN_URL = 'https://acme.atlassian.net/wiki/spaces/FE/pages/101/Login';

test('peer design review: the Confluence page is written to context/design-page.md and named in the prompt', async () => {
  const { repo, runner, ended } = setup({ docSource: fakeDocSource({ page: { title: 'Đăng nhập SSO', markdown: '## Luồng\n\nBước 1' } }) });
  const implement = { key: 'ABC-120', what: 'SSO', why: 'Users need it', analyze: 'Use OIDC' };
  const info = await runner.start({ key: 'ABC-121', title: 'x', action: 'review', target: 'design', mode: 'peer', designUrl: DESIGN_URL, review: { what: 'Review design', why: 'Check the flow' }, implement });
  await ended;
  assert.equal(info.dir, repo, 'design review runs in the main repo');
  const work = path.join(repo, '.agent-work', 'ABC-121');
  assert.equal(fs.readFileSync(path.join(work, 'context', 'design-page.md'), 'utf8'), `# Đăng nhập SSO\n\nSource: ${DESIGN_URL}\n\n## Luồng\n\nBước 1\n`);
  const prompt = fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8');
  assert.match(prompt, /^Primary inputs: context\/design-page\.md, implement-task\.md \(in \.agent-work\/ABC-121\/\)\.$/m);
  assert.match(prompt, /^The design page under review is in \.agent-work\/ABC-121\/context\/design-page\.md \(fetched from Confluence\)\. Review that page; do not open code\.$/m);
  assert.match(prompt, /^Review sub-task What: Review design$/m);
  assert.match(prompt, /^The linked implement task ABC-120 is summarized in \.agent-work\/ABC-121\/implement-task\.md/m);
  assert.equal(fs.existsSync(path.join(work, 'diff.patch')), false, 'design is a document: no diff');
});

test('peer review: a run without implement removes the stale implement-task.md from an earlier round', async () => {
  const { repo, events, runner } = setup();
  const waitEnds = async (n: number) => { while (events.filter((e) => e.event === 'run-end').length < n) await sleep(20); };
  const implement = { key: 'ABC-095', what: 'Dark mode', why: 'Users need it', analyze: 'Use the theme provider' };
  await runner.start({ key: 'ABC-150', title: 'x', action: 'review', target: 'design', mode: 'peer', implement });
  await waitEnds(1);
  const work = path.join(repo, '.agent-work', 'ABC-150');
  assert.match(fs.readFileSync(path.join(work, 'implement-task.md'), 'utf8'), /^# Implement task ABC-095$/m);
  assert.match(fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8'), /implement-task\.md/);

  await runner.start({ key: 'ABC-150', title: 'x', action: 'review', target: 'design', mode: 'peer' });
  await waitEnds(2);
  assert.equal(fs.existsSync(path.join(work, 'implement-task.md')), false, 'stale implement context is removed');
  const prompt = fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8');
  assert.doesNotMatch(prompt, /implement-task\.md/);
});

test('peer design review: a link the DocSource cannot read refuses the run before any run starts', async () => {
  const { repo, events, runner } = setup({ docSource: fakeDocSource({ canRead: false }) });
  await assert.rejects(runner.start({ key: 'ABC-122', title: 'x', action: 'review', target: 'design', mode: 'peer', designUrl: DESIGN_URL }), /Không đọc được trang design/);
  assert.equal(events.length, 0, 'no run-start');
  assert.equal(runner.isRunning('ABC-122'), false);
  assert.equal(fs.existsSync(path.join(repo, '.agent-work')), false, 'nothing written');
});

test('peer design review: a failed page fetch refuses the run with its message', async () => {
  const { repo, events, runner } = setup({ docSource: fakeDocSource({ error: 'Không có quyền đọc' }) });
  await assert.rejects(runner.start({ key: 'ABC-123', title: 'x', action: 'review', target: 'design', mode: 'peer', designUrl: DESIGN_URL }), /Không có quyền đọc/);
  assert.equal(events.length, 0, 'no run-start');
  assert.equal(fs.existsSync(path.join(repo, '.agent-work')), false, 'nothing written');
});

test('peer code review: diffs the fetched PR branch against base, not the local checkout', async () => {
  const { repo, root, runner, ended } = setup();
  withPrBranch(repo, root, 'feature/ABC-111-pr');
  fs.writeFileSync(path.join(repo, 'app.js'), 'local change\n');
  const info = await runner.start({ key: 'ABC-111', title: 'x', action: 'review', target: 'code', mode: 'peer', branch: 'feature/ABC-111-pr' });
  await ended;
  const patch = fs.readFileSync(path.join(repo, '.agent-work', 'ABC-111', 'diff.patch'), 'utf8');
  assert.match(patch, /pr\.js/);
  assert.doesNotMatch(patch, /app\.js/, 'the local edit is not part of the PR diff');
  let log = '';
  for (let i = 0; i < 50 && !/chế độ dự phòng/.test(log); i++) { log = fs.readFileSync(info.log, 'utf8'); if (!/chế độ dự phòng/.test(log)) await sleep(20); }
  assert.match(log, /^# chế độ dự phòng: CODE_HOST=none$/m, 'the none fallback is written to the log');
});

test('peer code review: a bad branch is refused before any run or worktree', async () => {
  const { repo, root, events, runner } = setup();
  withPrBranch(repo, root, 'feature/ABC-112-pr');
  for (const branch of [undefined, '', '-x', 'a..b', 'feature/a b', 'x'.repeat(201)]) {
    await assert.rejects(runner.start({ key: 'ABC-112', title: 'x', action: 'review', target: 'code', mode: 'peer', branch }), /Nhánh PR không hợp lệ/, String(branch));
  }
  assert.equal(events.length, 0, 'no run-start');
  assert.equal(fs.existsSync(path.join(repo, '.agent-work')), false, 'nothing written');
  assert.equal(fs.existsSync(path.join(root, 'wt')), false, 'no worktree');
});

test('peer code review: a branch that is not on origin fails with a readable reason, no run starts', async () => {
  const { repo, root, events, runner } = setup();
  withPrBranch(repo, root, 'feature/ABC-113-pr');
  await assert.rejects(runner.start({ key: 'ABC-113', title: 'x', action: 'review', target: 'code', mode: 'peer', branch: 'feature/none' }), /Không fetch được nhánh feature\/none từ origin/);
  assert.equal(events.length, 0);
  assert.equal(runner.isRunning('ABC-113'), false);
});

// A fake CodeHost whose PR answer the test can move between rounds.
function fakePrHost(state: { head: string; sha: string; patch: string; comments: PullRequestComment[]; url?: string }): CodeHost {
  return {
    kind: 'gh',
    capabilities: { pullRequests: true, review: true },
    available: async () => ({ ok: true }),
    pullRequests: async () => [],
    pullRequest: async () => ({ number: 95, title: 'Dark mode', head: state.head, base: 'main', url: state.url ?? 'https://github.com/acme/app/pull/95', author: 'alice', draft: false, headSha: state.sha }),
    pullRequestDiff: async () => state.patch,
    pullRequestComments: async () => state.comments,
    viewer: async () => 'dung',
    submitReview: async () => ({ url: null }),
  };
}

const PR_COMMENTS: PullRequestComment[] = [
  { author: 'alice', path: 'src/pr.ts', line: 3, body: 'Please rename this.', createdAt: '2026-12-01T09:00:00Z', kind: 'inline' },
  { author: 'bob', path: null, line: null, body: 'Overall fine.', createdAt: '2026-12-01T10:00:00Z', kind: 'review' },
];

test('peer code review from a PR: detached review worktree, all inputs written, headSha on run-start', async () => {
  const host = { head: 'feature/ABC-114-pr', sha: '', patch: 'diff --git a/pr.js b/pr.js\n--- a/pr.js\n+++ b/pr.js\n@@ -0,0 +1 @@\n+export {}\n', comments: PR_COMMENTS };
  const { repo, root, events, runner } = setup({ codeHost: fakePrHost(host) });
  host.sha = withPrBranch(repo, root, host.head);
  const review = { what: 'Review dark mode change', why: 'Check colours before merge' };
  const implement = { key: 'ABC-095', what: 'Dark mode', why: 'Users need it', analyze: 'Use the theme provider' };
  const info = await runner.start({ key: 'ABC-114', title: 'x', action: 'review', target: 'code', mode: 'peer', pr: 'https://github.com/acme/app/pull/95', review, implement });
  while (events.filter((e) => e.event === 'run-end').length < 1) await sleep(20);

  assert.equal(info.dir, path.join(root, 'wt', 'review-ABC-114'));
  assert.equal(git(info.dir, 'rev-parse', 'HEAD'), host.sha);
  assert.equal(git(info.dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD', 'detached, read-only head');
  assert.equal(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'the main repo is untouched');
  const work = path.join(info.dir, '.agent-work', 'ABC-114');
  const prompt = fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8');
  assert.match(prompt, /^Primary inputs: diff\.patch, pr-comments\.md, implement-task\.md \(in \.agent-work\/ABC-114\/\)\.$/m);
  assert.match(prompt, /^Pull request #95 "Dark mode" \(https:\/\/github\.com\/acme\/app\/pull\/95\) at head [0-9a-f]{40}: this run's worktree is that commit, read only\.$/m);
  assert.match(prompt, /^Review sub-task What: Review dark mode change$/m);
  assert.match(prompt, /^Review sub-task Why: Check colours before merge$/m);
  assert.match(prompt, /^Existing comments on the PR are in \.agent-work\/ABC-114\/pr-comments\.md\./m);
  assert.match(prompt, /^The linked implement task ABC-095 is summarized in \.agent-work\/ABC-114\/implement-task\.md/m);
  assert.match(fs.readFileSync(path.join(work, 'diff.patch'), 'utf8'), /\+export \{\}/);

  const comments = fs.readFileSync(path.join(work, 'pr-comments.md'), 'utf8');
  assert.match(comments, /^## 1\. @alice · src\/pr\.ts:3 · 2026-12-01T09:00:00Z$/m);
  assert.match(comments, /^Please rename this\.$/m);
  assert.match(comments, /^## 2\. @bob · review · 2026-12-01T10:00:00Z$/m);

  const task = fs.readFileSync(path.join(work, 'implement-task.md'), 'utf8');
  assert.match(task, /^# Implement task ABC-095$/m);
  assert.match(task, /^## What needs to be done$/m);
  assert.match(task, /^## Why it must be done$/m);
  assert.match(task, /^Users need it$/m);
  assert.match(task, /^## Analyze$/m);
  assert.match(task, /^Use the theme provider$/m);

  const start = events.find((e) => e.event === 'run-start');
  assert.equal(start?.headSha, host.sha);
  assert.equal(start?.cwd, info.dir);
});

test('peer code review from a PR: the review worktree is reused and moved to the new head', async () => {
  const host = { head: 'feature/ABC-115-pr', sha: '', patch: 'patch v1\n', comments: [] as PullRequestComment[] };
  const { repo, root, events, runner } = setup({ codeHost: fakePrHost(host) });
  host.sha = withPrBranch(repo, root, host.head);
  const start = () => runner.start({ key: 'ABC-115', title: 'x', action: 'review', target: 'code', mode: 'peer', pr: 'https://github.com/acme/app/pull/95' });
  const first = await start();
  while (events.filter((e) => e.event === 'run-end').length < 1) await sleep(20);

  git(repo, 'switch', '-q', host.head);
  fs.writeFileSync(path.join(repo, 'pr.js'), 'export const v = 2;\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'pr v2');
  host.sha = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'push', '-q', 'origin', host.head);
  git(repo, 'switch', '-q', 'main');
  const second = await start();
  while (events.filter((e) => e.event === 'run-end').length < 2) await sleep(20);

  assert.equal(second.dir, first.dir, 'the review worktree is kept between rounds');
  assert.equal(git(second.dir, 'rev-parse', 'HEAD'), host.sha);
  // The second round is a re-review: diff.patch is the range since the reviewed head, not the fake host's patch.
  const patch = fs.readFileSync(path.join(second.dir, '.agent-work', 'ABC-115', 'diff.patch'), 'utf8');
  assert.match(patch, /^-export \{\}$/m);
  assert.match(patch, /^\+export const v = 2;$/m);
  assert.equal(events.filter((e) => e.event === 'run-start').at(-1)?.headSha, host.sha);
});

// Values of a variadic flag: everything after it up to the next --flag.
const flagValues = (args: string[], name: string): string[] => {
  const i = args.indexOf(name);
  if (i < 0) return [];
  const rest = args.slice(i + 1);
  const end = rest.findIndex((a) => a.startsWith('--'));
  return end < 0 ? rest : rest.slice(0, end);
};

// A supported command (the adapter accepted every grant); tests that expect a refusal check the union directly.
const spec = (c: HarnessCommand): SpawnSpec => {
  if ('unsupported' in c) throw new Error(c.unsupported);
  return c;
};

test('harness commands: constants only, gemini quoted for cmd.exe on Windows', () => {
  const trackerAccess: AgentTrackerAccess = { via: 'tools', tools: [{ kind: 'mcp', server: 'atlassian', access: 'read' }], site: 'site.atlassian.net' };
  const impl = flagValues(spec(harnessCommand('claude', ACTIONS.implement, 'linux')).args, '--allowedTools');
  for (const t of ['Bash(npm run verify)', 'Bash(git diff *)', 'Bash(npx vitest *)', 'Bash(npm run *)']) assert.ok(impl.includes(t), t);
  const analyze = flagValues(spec(harnessCommand('claude', { ...ACTIONS.analyze, trackerAccess }, 'linux')).args, '--allowedTools');
  assert.ok(analyze.includes('mcp__atlassian__getJiraIssue') && analyze.includes('mcp__atlassian__searchJiraIssuesUsingJql'));
  assert.ok(!analyze.includes('mcp__atlassian__executeWrite'), 'doc actions only get the read tools');
  assert.ok(analyze.includes('Bash(git log *)'), 'every run reads git');
  assert.ok(!analyze.includes('Bash(npm run *)') && !analyze.includes('Bash(npm run verify)'), 'doc runs get no dev tools');
  assert.ok(flagValues(spec(harnessCommand('claude', ACTIONS.review, 'linux')).args, '--allowedTools').includes('Bash(npm run verify)'), 'review may verify');
  const deny = flagValues(spec(harnessCommand('claude', ACTIONS.implement, 'linux')).args, '--disallowedTools');
  for (const t of ['Bash(git push *)', 'Bash(rm *)', 'Bash(curl *)', 'Bash(npm install *)', 'Bash(npm publish *)']) assert.ok(deny.includes(t), t);
  assert.ok(!spec(harnessCommand('claude', { sync: true, grants: [] }, 'linux')).args.includes('--disallowedTools'), 'sync runs keep their own grant list');
  const extra = spec(harnessCommand('claude', { ...ACTIONS.analyze, extraTools: ['WebFetch'], skillDirs: ['/skills/x'] }, 'linux')).args;
  assert.ok(flagValues(extra, '--allowedTools').includes('WebFetch'), 'RUNNER_EXTRA_TOOLS');
  assert.deepEqual(flagValues(extra, '--add-dir'), ['/skills/x']);
  const withDocs = Object.keys(ACTIONS).filter((k) => ACTIONS[k]?.docs);
  assert.deepEqual(withDocs, ['analyze', 'options', 'design', 'plan', 'review'],'design / plan agents read Jira comments too (WM-23)');
  assert.ok(!spec(harnessCommand('claude', ACTIONS.implement, 'linux')).args.some((a) => a.startsWith('mcp__')), 'code agents get no Atlassian tools');
  const g = spec(harnessCommand('gemini', ACTIONS.analyze, 'win32'));
  assert.equal(g.verbatim, true);
  assert.equal(g.env?.GEMINI_CLI_TRUST_WORKSPACE, 'true');
  assert.equal(g.args[3], '"gemini --approval-mode auto_edit -p "Follow the instructions given on stdin exactly.""');
  assert.deepEqual(spec(harnessCommand('gemini', ACTIONS.analyze, 'linux')).args, ['--approval-mode', 'auto_edit', '-p', 'Follow the instructions given on stdin exactly.']);
  assert.throws(() => harnessCommand('cursor', ACTIONS.analyze), /không hỗ trợ/);
  // A tracker that asks for MCP on a harness with capabilities.mcp: none -> unsupported, the runner must not spawn.
  assert.deepEqual(harnessCommand('gemini', { ...ACTIONS.analyze, trackerAccess }, 'linux'), { unsupported: 'gemini cannot grant MCP server atlassian' });
});

test('per-agent model flag: claude before the variadic --allowedTools, gemini after the approval mode', () => {
  const c = spec(harnessCommand('claude', { ...ACTIONS.implement, model: 'sonnet' }, 'linux'));
  assert.deepEqual(c.args.slice(6, 8), ['--model', 'sonnet']);
  assert.ok(c.args.indexOf('--model') < c.args.indexOf('--allowedTools'));
  assert.deepEqual(spec(harnessCommand('gemini', { ...ACTIONS.analyze, model: 'sonnet' }, 'linux')).args, ['--approval-mode', 'auto_edit', '-m', 'sonnet', '-p', 'Follow the instructions given on stdin exactly.']);
});

test('agents file: a disabled skill refuses to start; harness and model come from the file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-agents-run-'));
  const agentsFile = path.join(dir, 'agents.json');
  fs.writeFileSync(agentsFile, JSON.stringify({ 'code-implementer': { enabled: false }, 'requirement-analyzer': { harness: 'gemini', model: 'sonnet' } }));
  const { root, repo } = tempRepo();
  const seen: { h: string; model: unknown }[] = [];
  let resolveEnd: (ev: RunEvent) => void = () => {};
  const ended = new Promise<RunEvent>((r) => { resolveEnd = r; });
  const runner = createRunner({
    config: { repo, base: 'main', worktreeRoot: path.join(root, 'wt'), harness: 'claude', reviewHarness: 'claude', skillsDir: SKILLS, agentsFile } as RunnerConfig,
    agents: AGENTS,
    vcs: VCS,
    editor: EDITOR,
    appendEvent: (ev) => { if (ev.event === 'run-end') resolveEnd(ev); },
    commandFor: (h, action) => { seen.push({ h, model: action.model }); return fakeCommand(); },
  });
  await assert.rejects(runner.start({ key: 'ABC-120', title: 'x', action: 'implement' }), /đang tắt/);
  const info = await runner.start({ key: 'ABC-121', title: 'x', action: 'analyze' });
  await ended;
  assert.equal(info.harness, 'gemini');
  assert.deepEqual(seen, [{ h: 'gemini', model: 'sonnet' }]);
});

test('runner refuses to spawn when the adapter cannot grant what the run asks for', async () => {
  const { events, ended, runner } = setup({ commandFor: () => ({ unsupported: 'gemini cannot grant MCP server atlassian' }) });
  const info = await runner.start({ key: 'ABC-122', title: 'x', action: 'analyze' });
  const end = await ended;
  assert.equal(end.exitCode, -1);
  assert.match(String(end.error), /^Harness gemini không dùng được: gemini cannot grant MCP server atlassian$/);
  assert.equal(events.filter((e) => e.event === 'run-start').length, 1);
  assert.equal(runner.isRunning('ABC-122'), false);
  assert.equal(fs.existsSync(path.join(info.dir, '.agent-work', 'ABC-122', 'status.jsonl')), false);
});

test('prompt: one tracker line per access kind, only for doc-reading actions', () => {
  const p = (action: Action, extra: Record<string, unknown> = {}) => buildPrompt({ skillText: 'S', skillDir: '/s', action, key: 'ABC-1', title: 't', base: 'main', ...extra });
  const filesMissing = p(ACTIONS.analyze, { trackerAccess: { via: 'context-files' } });
  assert.match(filesMissing, /^The task's Jira context is not in \.agent-work\/ABC-1\/context\/ for this run\. No tracker tools are available in this run\. Write anything missing as an open question\.$/m);
  const files = p(ACTIONS.analyze, { trackerAccess: { via: 'context-files' }, contextAt: '2026-12-01T01:00:00.000Z' });
  assert.match(files, /^The task's tracker context is in \.agent-work\/ABC-1\/context\/\. No tracker tools are available in this run\.$/m);
  assert.doesNotMatch(files, /is not in \.agent-work\/ABC-1\/context\//);
  const tools = p(ACTIONS.analyze, { trackerAccess: { via: 'tools', tools: [{ kind: 'mcp', server: 'atlassian', access: 'read' }], site: 'site.atlassian.net' } });
  assert.match(tools, /^If \.agent-work\/ABC-1\/context\/ is missing or does not answer something, use the tracker tools granted to this run\. Tracker site: site\.atlassian\.net\. Issue: ABC-1\.$/m);
  const noSite = p(ACTIONS.analyze, { trackerAccess: { via: 'tools', tools: [], site: null } });
  assert.match(noSite, /^If .*use the tracker tools granted to this run\. Issue: ABC-1\.$/m);
  const none = p(ACTIONS.analyze, { trackerAccess: { via: 'none' } });
  assert.match(none, /^No tracker tools are available in this run\. Write anything missing as an open question\.$/m);
  assert.doesNotMatch(p(ACTIONS.analyze), /tracker/, 'no access object -> no claim');
  assert.doesNotMatch(p(ACTIONS.implement, { trackerAccess: { via: 'tools', tools: [], site: null } }), /tracker tools/);
  assert.doesNotMatch(p(ACTIONS.plan, { trackerAccess: { via: 'none' } }), /Jira site|Jira issue/);
});

test('prompt: the decisions line only when the human answered, fresh and resumed (docs/14 §7 B)', () => {
  const base = { skillText: 'S', skillDir: '/s', action: ACTIONS.analyze, key: 'ABC-1', title: 'T', base: 'main' };
  const line = /^The human answered open questions from earlier docs in \.agent-work\/ABC-1\/decisions\.json .*Follow them\.$/m;
  assert.match(buildPrompt({ ...base, decided: true }), line);
  assert.match(buildPrompt({ ...base, decided: true, resume: true }), line);
  assert.doesNotMatch(buildPrompt(base), /decisions\.json/);
  assert.doesNotMatch(buildPrompt({ ...base, resume: true }), /decisions\.json/);
});

test('prompt: skill is referenced by path, inlined only when the adapter needs it', () => {
  const base = { skillText: 'SKILL BODY', skillDir: '/s', action: ACTIONS.analyze, key: 'ABC-1', title: 'T', note: '', base: 'main' };
  const pointer = buildPrompt(base);
  assert.ok(pointer.includes(`Follow the skill instructions in ${path.join('/s', 'SKILL.md')}. Read it first.`));
  assert.doesNotMatch(pointer, /SKILL BODY/);
  const inline = buildPrompt({ ...base, inlineSkill: true });
  assert.match(inline, /=== SKILL INSTRUCTIONS ===\nSKILL BODY$/);
  assert.doesNotMatch(inline, /Follow the skill instructions/);
});

test('prompt: a PR review asks for suggested-comments.json; wrong-findings.json is named only when it exists', () => {
  const p = (extra: Record<string, unknown>) => buildPrompt({ skillText: 'S', skillDir: '/s', action: ACTIONS.review, key: 'ABC-1', title: 't', base: 'main', ...extra });
  const pr = { number: 95, url: 'https://github.com/acme/app/pull/95', title: 'Dark mode', headSha: 'a'.repeat(40) };
  const review = p({ peer: { pr } });
  assert.match(review, /^Also write \.agent-work\/ABC-1\/suggested-comments\.json as one JSON object/m);
  assert.doesNotMatch(review, /wrong-findings/);
  assert.match(p({ peer: { pr, wrongFindings: true } }), /^Findings the human marked wrong \(with reasons\) are in \.agent-work\/ABC-1\/wrong-findings\.json: do not raise them again\.$/m);
  assert.doesNotMatch(p({ peer: { branch: 'feature/x' } }), /suggested-comments/, 'only a PR review asks for the JSON');
});

test('prompt: a resumed session gets only the headless line, the progress line and the note', () => {
  const base = { skillText: 'SKILL BODY', skillDir: '/s', action: ACTIONS.analyze, key: 'ABC-1', title: 'T', base: 'main', contextAt: '2026-12-01T01:00:00.000Z', resume: true };
  const headless = 'You are running headless: no human can answer questions during this run. Record open questions in your output files instead.';
  const progress = /^Progress \(Work Monitor\): .*\.agent-work\/ABC-1\/progress\.jsonl\. Never edit earlier lines\. Skip it when the mode has no numbered steps\.$/m;
  const [first, second] = buildPrompt(base).split('\n');
  assert.equal(first, headless);
  assert.match(second ?? '', progress);
  assert.equal(buildPrompt(base).split('\n').length, 2);
  const withNote = buildPrompt({ ...base, note: 'Chỉ sửa UI' });
  assert.equal(withNote.split('\n').length, 4);
  assert.match(withNote, /^Note from the human:\nChỉ sửa UI$/m);
  assert.doesNotMatch(withNote, /SKILL|Task key|Task title|Jira|context|diff\.patch/);
});

test('prompt: asks for one progress line per numbered skill step, fresh and resumed', () => {
  const p = buildPrompt({ skillText: 'S', skillDir: '/s', action: ACTIONS.analyze, key: 'ABC-1', title: 'T', base: 'main' });
  assert.match(p, /^Progress \(Work Monitor\): .*"step":<n>,"of":<total steps of this mode>.*\.agent-work\/ABC-1\/progress\.jsonl\. Never edit earlier lines\. Skip it when the mode has no numbered steps\.$/m);
  assert.equal(p.split('\n').filter((l) => l.startsWith('Progress (Work Monitor):')).length, 1, 'one line only');
  const resumed = buildPrompt({ skillText: 'S', skillDir: '/s', action: ACTIONS.analyze, key: 'ABC-2', title: 'T', base: 'main', resume: true });
  assert.match(resumed, /^Progress \(Work Monitor\): .*\.agent-work\/ABC-2\/progress\.jsonl\./m);
});

test('prompt: a resume for an adapter without sessionNotFound keeps the task key and skill pointer, never the skill text', () => {
  const base = { skillText: 'SKILL BODY', skillDir: '/s', action: ACTIONS.analyze, key: 'ABC-1', title: 'T', note: 'Chỉ sửa UI', base: 'main', resume: true, resumeKey: true };
  const p = buildPrompt(base);
  assert.match(p, /^Task key: ABC-1$/m);
  assert.match(p, /^Progress \(Work Monitor\): .*\.agent-work\/ABC-1\/progress\.jsonl\./m);
  assert.ok(p.includes(`Follow the skill instructions in ${path.join('/s', 'SKILL.md')}. Read it first.`));
  assert.match(p, /Note from the human:\nChỉ sửa UI/);
  assert.doesNotMatch(p, /SKILL BODY/);
  assert.doesNotMatch(buildPrompt({ ...base, inlineSkill: true }), /SKILL BODY/, 'inlineSkill never re-sends the text on resume');
});

test('prompt: primary inputs, fallback and the based-on line copied from Current versions', () => {
  const versions = ['analysis.md@aaaaaaa', 'design.md@bbbbbbb'];
  const p = (action: Action, extra: { versions?: string[] } = {}) => buildPrompt({ skillText: 'S', skillDir: '/s', action, key: 'ABC-1', title: 'T', base: 'main', ...extra });
  const plan = p(ACTIONS.plan, { versions });
  assert.match(plan, /^Primary inputs: design\.md, analysis\.md \(in \.agent-work\/ABC-1\/\)\.$/m);
  assert.match(plan, /^Fallback: context\/; open it only when a primary input is missing or does not answer something\.$/m);
  assert.match(plan, /^Current versions: analysis\.md@aaaaaaa, design\.md@bbbbbbb$/m);
  assert.ok(plan.includes('Write <!-- based-on: analysis.md@aaaaaaa, design.md@bbbbbbb --> as the first line of every doc you write.'));
  assert.match(p(ACTIONS.analyze), /^No fallback: the primary inputs are enough\.$/m);
  assert.match(p(ACTIONS.implement), /^Fallback: design\.md, then context\/; open it only when a primary input is missing or does not answer something\.$/m);
  assert.match(p(ACTIONS['test-checklist']), /^Skill input: ABC-1 mode=checklist$/m);
  assert.doesNotMatch(p(ACTIONS['test-checklist']), /Primary inputs|Current versions|based-on/, 'not in the §2.3 table');
  assert.doesNotMatch(p(ACTIONS.plan), /Current versions|based-on/, 'no history yet -> no version line');
});

test('prompt: a resumed session gets the delta lines too, never the skill text', () => {
  const deltas = ['This is a re-review. Old findings in review-design.md.', 'analysis.md has changed; see changes/analysis.md.diff.'];
  const p = buildPrompt({ skillText: 'SKILL BODY', skillDir: '/s', action: ACTIONS.design, key: 'ABC-1', title: 'T', base: 'main', resume: true, versions: ['analysis.md@aaaaaaa'], deltas });
  assert.match(p, /^This is a re-review\. Old findings in review-design\.md\.$/m);
  assert.match(p, /^analysis\.md has changed; see changes\/analysis\.md\.diff\.$/m);
  assert.match(p, /^Current versions: analysis\.md@aaaaaaa$/m, 'the resumed writer refreshes its based-on line');
  assert.doesNotMatch(p, /SKILL BODY|Primary inputs/);
});

test('run creates a task worktree + branch, passes the skill via stdin, emits start/end with status', async () => {
  const { root, repo, events, ended, runner } = setup();
  const info = await runner.start({ key: 'ABC-101', title: 'Màn hình đăng nhập', action: 'analyze', note: 'BA doc: https://wiki/x' });
  assert.equal(info.dir, path.join(root, 'wt', 'ABC-101'));
  assert.equal(runner.isRunning('ABC-101'), true);
  const end = await ended;
  assert.equal(git(info.dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feature/ABC-101-man-hinh-dang-nhap');
  assert.equal(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'main repo untouched');
  const prompt = fs.readFileSync(path.join(info.dir, '.agent-work', 'ABC-101', 'prompt.txt'), 'utf8');
  assert.match(prompt, /Skill input: ABC-101 mode=analyze/);
  assert.match(prompt, /BA doc: https:\/\/wiki\/x/);
  assert.match(prompt, /^No tracker tools are available in this run\. Write anything missing as an open question\.$/m, 'no tracker access -> the none line');
  assert.match(prompt, /Follow the skill instructions in .*requirement-analyzer[\\/]SKILL\.md\. Read it first\./, 'skill is referenced, not inlined');
  assert.doesNotMatch(prompt, /name: requirement-analyzer/, 'SKILL.md content is not inlined');
  assert.match(prompt, /^Progress \(Work Monitor\): .*\.agent-work\/ABC-101\/progress\.jsonl\./m);
  assert.deepEqual(events.map((e) => e.event), ['run-start', 'run-end']);
  assert.equal(events[0]?.harness, 'gemini');
  assert.equal(end.exitCode, 0);
  assert.equal(end.status.step, 'P5');
  assert.match(runner.logTail('ABC-101') ?? '', /fake agent done/);
  assert.equal(runner.isRunning('ABC-101'), false);
});

// Writes progress lines (plus one bad line) and finishes later, so running() can catch them mid-run.
const PROGRESS_FAKE = `
const fs = require('fs');
const [, mode] = process.argv;
let d = '';
process.stdin.on('data', (c) => d += c).on('end', () => {
  if (mode === 'quick') return;
  const key = /Task key: (\\S+)/.exec(d)[1];
  const dir = '.agent-work/' + key;
  fs.mkdirSync(dir, { recursive: true });
  const f = dir + '/progress.jsonl';
  fs.appendFileSync(f, 'not json\\n');
  fs.appendFileSync(f, JSON.stringify({ step: 1, of: 3, label: 'Đọc yêu cầu' }) + '\\n');
  fs.appendFileSync(f, JSON.stringify({ step: 2, of: 3, label: 'Viết phân tích' }) + '\\n');
  fs.appendFileSync(f, '{"step":4,"of":3,"label":"bad"}\\n');
  setTimeout(() => fs.appendFileSync(f, JSON.stringify({ step: 2, of: 3, label: 'Viết xong' }) + '\\n'), 300);
  setTimeout(() => process.exit(0), 900);
});`;

test('progress: running() reads progress.jsonl; first-seen time kept; run-end carries the final steps', async () => {
  const { runner, ended } = setup({ commandFor: () => ({ cmd: process.execPath, args: ['-e', PROGRESS_FAKE, 'full'] }), typicalMsFor: () => 42000 });
  const info = await runner.start({ key: 'ABC-310', title: 'x', action: 'analyze' });
  let row = runner.running().find((r) => r.key === 'ABC-310');
  for (let i = 0; i < 100 && (row?.steps.length ?? 0) < 2; i++) { await sleep(20); row = runner.running().find((r) => r.key === 'ABC-310'); }
  assert.deepEqual(row?.steps.map((s) => [s.step, s.of, s.label]), [[1, 3, 'Đọc yêu cầu'], [2, 3, 'Viết phân tích']]);
  assert.equal(row?.typicalMs, 42000);
  const firstAt = row?.steps[0]?.at;
  for (let i = 0; i < 100 && row?.steps[1]?.label !== 'Viết xong'; i++) { await sleep(20); row = runner.running().find((r) => r.key === 'ABC-310'); }
  assert.equal(row?.steps[1]?.label, 'Viết xong', 'newest line per step wins');
  assert.equal(row?.steps[0]?.at, firstAt, 'first-seen time is kept');
  const end = await ended;
  assert.deepEqual(end.steps.map((s: { step: number }) => s.step), [1, 2]);
  assert.equal(end.steps[1].label, 'Viết xong');
  assert.equal(end.failReason, undefined);

  // A fresh file per run: a leftover step never shows up in the next run.
  const file = path.join(info.dir, '.agent-work', 'ABC-310', 'progress.jsonl');
  fs.writeFileSync(file, '{"step":9,"of":9,"label":"old"}\n');
  await runner.start({ key: 'ABC-310', title: 'x', action: 'analyze' });
  const afterStart = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  assert.doesNotMatch(afterStart, /"step":9/, 'the stale line is gone before the new run writes anything');
  await new Promise<void>((r) => { const t = setInterval(() => { if (!runner.isRunning('ABC-310')) { clearInterval(t); r(); } }, 20); });
});

test('history: manual edits and numbered run commits with action, target and status', async () => {
  const { repo, runner, events } = setup();
  git(repo, 'switch', '-q', '-c', 'feature/ABC-130-x');
  const work = path.join(repo, '.agent-work', 'ABC-130');
  const waitEnds = async (n: number) => { while (events.filter((e) => e.event === 'run-end').length < n) await sleep(20); };
  const subjects = () => git(work, 'log', '--format=%s').split('\n');
  // A hand edit of a version file: the pre-run commit only happens when there is something to commit.
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'design.md'), 'hand edit\n');
  await runner.start({ key: 'ABC-130', title: 'x', action: 'analyze' });
  await waitEnds(1);
  assert.ok(subjects().includes('manual edits'), 'pre-run state committed');
  assert.ok(subjects().includes('run 1 · analyze · needs-human'));
  await runner.start({ key: 'ABC-130', title: 'x', action: 'review', target: 'design' });
  await waitEnds(2);
  assert.ok(subjects().includes('run 2 · review(design) · needs-human'), 'target in the message');
});

test('review prompt: primary inputs per target, fallback only where the table has one', async () => {
  const { repo, runner, events } = setup();
  git(repo, 'switch', '-q', '-c', 'feature/ABC-131-x');
  const work = path.join(repo, '.agent-work', 'ABC-131');
  const waitEnds = async (n: number) => { while (events.filter((e) => e.event === 'run-end').length < n) await sleep(20); };
  const prompts: string[] = [];
  for (const [i, target] of ['design', 'plan', 'code'].entries()) {
    await runner.start({ key: 'ABC-131', title: 'x', action: 'review', target });
    await waitEnds(i + 1);
    prompts.push(fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8'));
  }
  assert.match(prompts[0] ?? '', /^Primary inputs: design\.md, analysis\.md \(in \.agent-work\/ABC-131\/\)\.$/m);
  assert.match(prompts[0] ?? '', /^Fallback: context\/ \(only to check the original AC\);/m);
  assert.match(prompts[1] ?? '', /^Primary inputs: PLAN\.md, design\.md \(in \.agent-work\/ABC-131\/\)\.$/m);
  assert.match(prompts[1] ?? '', /^No fallback: the primary inputs are enough\.$/m);
  assert.match(prompts[2] ?? '', /^Primary inputs: diff\.patch, PLAN\.md \(in \.agent-work\/ABC-131\/\)\.$/m);
  assert.match(prompts[2] ?? '', /^No fallback: the primary inputs are enough\.$/m);
});

// Review fake: writes argv[1] (a review file) with argv[2] as its text, and saves the prompt it got.
const DOC_FAKE = `
const fs = require('fs');
const path = require('path');
const [, file, text] = process.argv;
let d = '';
process.stdin.on('data', (c) => d += c).on('end', () => {
  const key = /Task key: (\\S+)/.exec(d)[1];
  const dir = path.join('.agent-work', key);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'prompt.txt'), d);
  fs.writeFileSync(path.join(dir, file), text);
  fs.appendFileSync(path.join(dir, 'status.jsonl'), JSON.stringify({ skill: 'reviewer', status: 'needs-human', step: 'P4' }) + '\\n');
});`;

test('re-review: the previous review commit yields changes/<doc>.diff and a re-review prompt', async () => {
  const { repo, runner, events } = setup({ commandFor: () => ({ cmd: process.execPath, args: ['-e', DOC_FAKE, 'review-design.md', 'review v1\n'] }) });
  git(repo, 'switch', '-q', '-c', 'feature/ABC-132-x');
  const work = path.join(repo, '.agent-work', 'ABC-132');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'design.md'), 'design v1\n');
  const waitEnds = async (n: number) => { while (events.filter((e) => e.event === 'run-end').length < n) await sleep(20); };

  await runner.start({ key: 'ABC-132', title: 'x', action: 'review', target: 'design' });
  await waitEnds(1);
  assert.doesNotMatch(fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8'), /re-review/);
  fs.writeFileSync(path.join(work, 'design.md'), 'design v2\n');
  await runner.start({ key: 'ABC-132', title: 'x', action: 'review', target: 'design' });
  await waitEnds(2);

  const prompt = fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8');
  assert.match(prompt, /^This is a re-review\. The old findings are in \.agent-work\/ABC-132\/review-design\.md; the changes since that review are in \.agent-work\/ABC-132\/changes\/\./m);
  const patch = fs.readFileSync(path.join(work, 'changes', 'design.md.diff'), 'utf8');
  assert.match(patch, /^-design v1$/m);
  assert.match(patch, /^\+design v2$/m);
  assert.ok(git(work, 'log', '--format=%s').split('\n').includes('run 1 · review(design) · needs-human'));
});

test('re-review: a later re-review with no input change leaves no stale changes/ diff', async () => {
  let runs = 0;
  const { repo, runner, events } = setup({ commandFor: () => ({ cmd: process.execPath, args: ['-e', DOC_FAKE, 'review-design.md', `review ${++runs}\n`] }) });
  git(repo, 'switch', '-q', '-c', 'feature/ABC-135-x');
  const work = path.join(repo, '.agent-work', 'ABC-135');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'design.md'), 'design v1\n');
  const review = async (count: number) => {
    await runner.start({ key: 'ABC-135', title: 'x', action: 'review', target: 'design' });
    while (events.filter((e) => e.event === 'run-end').length < count) await sleep(20);
  };

  await review(1);
  fs.writeFileSync(path.join(work, 'design.md'), 'design v2\n');
  await review(2);
  assert.ok(fs.existsSync(path.join(work, 'changes', 'design.md.diff')), 'review 2 sees the v1 -> v2 change');
  await review(3);
  assert.equal(fs.existsSync(path.join(work, 'changes', 'design.md.diff')), false, 'nothing changed since review 2');
});

test('re-review of code: diff.patch is not diffed; the prompt says to re-read the full patch', async () => {
  let runs = 0;
  const { repo, runner, events } = setup({ commandFor: () => ({ cmd: process.execPath, args: ['-e', DOC_FAKE, 'review-code.md', `review ${++runs}\n`] }) });
  git(repo, 'switch', '-q', '-c', 'feature/ABC-137-x');
  const work = path.join(repo, '.agent-work', 'ABC-137');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'PLAN.md'), 'plan v1\n');
  const review = async (count: number) => {
    await runner.start({ key: 'ABC-137', title: 'x', action: 'review', target: 'code' });
    while (events.filter((e) => e.event === 'run-end').length < count) await sleep(20);
  };

  await review(1);
  fs.writeFileSync(path.join(work, 'PLAN.md'), 'plan v2\n');
  await review(2);

  const prompt = fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8');
  assert.match(prompt, /^This is a re-review\. The old findings are in \.agent-work\/ABC-137\/review-code\.md\. diff\.patch is not versioned: read this run's \.agent-work\/ABC-137\/diff\.patch and check each old finding first\. changes\/ holds only the changed PLAN\.md, if any\.$/m);
  assert.match(fs.readFileSync(path.join(work, 'changes', 'PLAN.md.diff'), 'utf8'), /^\+plan v2$/m);
  assert.equal(fs.existsSync(path.join(work, 'changes', 'diff.patch.diff')), false, 'the patch is never committed, so never diffed');
});

// A peer PR review whose fake reviewer writes review-code.md, like the reviewer skill does.
function prReviewFixture(key: string, branch: string) {
  const host = { head: branch, sha: '', patch: 'patch v1\n', comments: [] as PullRequestComment[], url: undefined as string | undefined };
  const ctx = setup({ codeHost: fakePrHost(host), commandFor: () => ({ cmd: process.execPath, args: ['-e', DOC_FAKE, 'review-code.md', 'old finding\n'] }) });
  host.sha = withPrBranch(ctx.repo, ctx.root, branch);
  const start = (note?: string) => ctx.runner.start({ key, title: 'x', action: 'review', target: 'code', mode: 'peer', pr: 'https://github.com/acme/app/pull/95', note });
  const waitEnds = async (n: number) => { while (ctx.events.filter((e) => e.event === 'run-end').length < n) await sleep(20); };
  const work = () => path.join(ctx.root, 'wt', `review-${key}`, '.agent-work', key);
  const logOf = async (info: { log: string }) => {
    let log = '';
    for (let i = 0; i < 50 && !/\[runner\] /.test(log); i++) { log = fs.readFileSync(info.log, 'utf8'); if (!/\[runner\] /.test(log)) await sleep(20); }
    return log;
  };
  return { ...ctx, host, start, waitEnds, work, logOf };
}

test('peer PR review: the prompt asks for tour.json; a new run drops the stale tour files', async () => {
  const f = prReviewFixture('ABC-146', 'feature/ABC-146-pr');
  await f.start();
  await f.waitEnds(1);
  assert.match(fs.readFileSync(path.join(f.work(), 'prompt.txt'), 'utf8'), /PR tour: also write \.agent-work\/ABC-146\/tour\.json/);
  fs.writeFileSync(path.join(f.work(), 'tour.json'), '{}');
  fs.writeFileSync(path.join(f.work(), 'tour-state.json'), '{}');
  await f.start('force');
  await f.waitEnds(2);
  assert.equal(fs.existsSync(path.join(f.work(), 'tour.json')), false, 'the stale tour is gone');
  assert.equal(fs.existsSync(path.join(f.work(), 'tour-state.json')), false, 'the stale marks are gone');
});

test('re-review from a PR: the second diff holds only the new commits, with the old findings', async () => {
  const f = prReviewFixture('ABC-140', 'feature/ABC-140-pr');
  const first = await f.start();
  await f.waitEnds(1);
  const firstSha = f.host.sha;
  assert.equal(fs.readFileSync(path.join(f.work(), 'diff.patch'), 'utf8'), 'patch v1\n', 'no previous head: the full PR diff');
  assert.equal(fs.readFileSync(path.join(f.work(), 'reviewed-head'), 'utf8').trim(), `${firstSha} https://github.com/acme/app/pull/95`);
  assert.equal(fs.existsSync(path.join(f.work(), 'previous-findings.md')), false);
  assert.doesNotMatch(fs.readFileSync(path.join(f.work(), 'prompt.txt'), 'utf8'), /Re-review|Full PR diff/);

  git(f.repo, 'switch', '-q', f.host.head);
  fs.writeFileSync(path.join(f.repo, 'round2.js'), 'export const round = 2;\n');
  git(f.repo, 'add', '.');
  git(f.repo, 'commit', '-q', '-m', 'round 2');
  f.host.sha = git(f.repo, 'rev-parse', 'HEAD');
  git(f.repo, 'push', '-q', 'origin', f.host.head);
  git(f.repo, 'switch', '-q', 'main');

  const second = await f.start();
  await f.waitEnds(2);
  assert.equal(second.dir, first.dir, 'same review worktree');
  const patch = fs.readFileSync(path.join(f.work(), 'diff.patch'), 'utf8');
  assert.match(patch, /round2\.js/);
  assert.doesNotMatch(patch, /pr\.js/, 'round 1 is not reviewed again');
  assert.equal(fs.readFileSync(path.join(f.work(), 'previous-findings.md'), 'utf8'), 'old finding\n');
  const prompt = fs.readFileSync(path.join(f.work(), 'prompt.txt'), 'utf8');
  assert.match(prompt, new RegExp(`^Re-review: only changes since ${firstSha.slice(0, 7)}; previous findings in \\.agent-work/ABC-140/previous-findings\\.md\\. Mark each old finding Resolved / Still open before new findings\\.$`, 'm'));
  assert.match(prompt, /^Primary inputs: diff\.patch, pr-comments\.md, previous-findings\.md \(in \.agent-work\/ABC-140\/\)\.$/m);
  assert.match(await f.logOf(second), new RegExp(`^# re-review: diff ${firstSha.slice(0, 7)}\\.\\.${f.host.sha.slice(0, 7)}; previous findings in previous-findings\\.md$`, 'm'));
  assert.equal(fs.readFileSync(path.join(f.work(), 'reviewed-head'), 'utf8').trim(), `${f.host.sha} https://github.com/acme/app/pull/95`);
});

test('re-review from a PR: a force-push reviews the whole PR and says why', async () => {
  const f = prReviewFixture('ABC-141', 'feature/ABC-141-pr');
  await f.start();
  await f.waitEnds(1);
  const old = f.host.sha;

  git(f.repo, 'switch', '-q', f.host.head);
  git(f.repo, 'reset', '-q', '--hard', 'main');
  fs.writeFileSync(path.join(f.repo, 'forced.js'), 'export const forced = true;\n');
  git(f.repo, 'add', '.');
  git(f.repo, 'commit', '-q', '-m', 'rewritten');
  f.host.sha = git(f.repo, 'rev-parse', 'HEAD');
  f.host.patch = 'full after force-push\n';
  git(f.repo, 'push', '-q', '--force', 'origin', f.host.head);
  git(f.repo, 'switch', '-q', 'main');

  const second = await f.start();
  await f.waitEnds(2);
  assert.equal(fs.readFileSync(path.join(f.work(), 'diff.patch'), 'utf8'), 'full after force-push\n');
  assert.equal(fs.existsSync(path.join(f.work(), 'previous-findings.md')), false);
  const prompt = fs.readFileSync(path.join(f.work(), 'prompt.txt'), 'utf8');
  assert.match(prompt, new RegExp(`^Full PR diff: the last reviewed commit ${old.slice(0, 7)} is not in this PR's history \\(force-push\\)$`, 'm'));
  assert.match(await f.logOf(second), /^# force-push: review lại toàn bộ$/m);
});

test('re-review from a PR: the same head is refused unless the note says force', async () => {
  const f = prReviewFixture('ABC-142', 'feature/ABC-142-pr');
  await f.start();
  await f.waitEnds(1);
  const sha = f.host.sha;

  await assert.rejects(f.start(), new RegExp(`PR chưa có commit mới kể từ lần review trước \\(${sha.slice(0, 7)}\\)`));
  assert.equal(f.events.filter((e) => e.event === 'run-start').length, 1, 'no second run started');
  assert.equal(fs.readFileSync(path.join(f.work(), 'diff.patch'), 'utf8'), 'patch v1\n', 'the last diff is untouched');

  f.host.patch = 'forced full\n';
  const second = await f.start('Force review lại toàn bộ');
  await f.waitEnds(2);
  assert.equal(fs.readFileSync(path.join(f.work(), 'diff.patch'), 'utf8'), 'forced full\n');
  assert.match(await f.logOf(second), /^# same head: review lại toàn bộ \(ghi chú force\)$/m);
  const prompt = fs.readFileSync(path.join(f.work(), 'prompt.txt'), 'utf8');
  assert.match(prompt, /^Full PR diff: the head has not changed since the last review and the note asks for a full re-review$/m);
});

test('re-review from a PR: a head reviewed on another PR of the card does not count', async () => {
  const f = prReviewFixture('ABC-144', 'feature/ABC-144-pr');
  await f.start();
  await f.waitEnds(1);
  f.host.url = 'https://github.com/acme/app/pull/96';
  f.host.patch = 'other pr full\n';
  await f.start();
  await f.waitEnds(2);
  assert.equal(fs.readFileSync(path.join(f.work(), 'diff.patch'), 'utf8'), 'other pr full\n', 'same sha, other PR: not refused, full diff');
  assert.equal(fs.readFileSync(path.join(f.work(), 'reviewed-head'), 'utf8').trim(), `${f.host.sha} https://github.com/acme/app/pull/96`);
});

test('re-review from a PR: a failed run does not mark its head reviewed', async () => {
  const host = { head: 'feature/ABC-143-pr', sha: '', patch: 'patch v1\n', comments: [] as PullRequestComment[] };
  const { repo, root, events, runner } = setup({ codeHost: fakePrHost(host) });
  host.sha = withPrBranch(repo, root, host.head);
  process.env.FAKE_FAIL = '1';
  try {
    await runner.start({ key: 'ABC-143', title: 'x', action: 'review', target: 'code', mode: 'peer', pr: 'https://github.com/acme/app/pull/95' });
    while (events.filter((e) => e.event === 'run-end').length < 1) await sleep(20);
  } finally {
    delete process.env.FAKE_FAIL;
  }
  assert.equal(events.find((e) => e.event === 'run-end')?.exitCode, 3);
  assert.equal(fs.existsSync(path.join(root, 'wt', 'review-ABC-143', '.agent-work', 'ABC-143', 'reviewed-head')), false);
});

test('resume: a resumed writer gets the current versions, so its based-on line is refreshed', async () => {
  // Saves the prompt it got on stdin as prompt-<fresh|resume>.txt.
  const RESUME_FAKE = `
const fs = require('fs');
const path = require('path');
const [, mode] = process.argv;
let d = '';
process.stdin.on('data', (c) => d += c).on('end', () => {
  fs.writeFileSync(path.join('.agent-work', 'ABC-136', 'prompt-' + mode + '.txt'), d);
});`;
  const commandFor: CommandFor = (h, action, platform, s) => ({ cmd: process.execPath, args: ['-e', RESUME_FAKE, s && s.resume ? 'resume' : 'fresh'] });
  const { repo, runner, events } = setup({ harness: 'claude', commandFor });
  git(repo, 'switch', '-q', '-c', 'feature/ABC-136-x');
  const work = path.join(repo, '.agent-work', 'ABC-136');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'analysis.md'), 'analysis v1\n');
  const waitEnds = async (n: number) => { while (events.filter((e) => e.event === 'run-end').length < n) await sleep(20); };

  await runner.start({ key: 'ABC-136', title: 'x', action: 'design' });
  await waitEnds(1);
  fs.writeFileSync(path.join(work, 'analysis.md'), 'analysis v2\n');
  await runner.start({ key: 'ABC-136', title: 'x', action: 'design' });
  await waitEnds(2);

  const sha = git(work, 'log', '-1', '--format=%H', '--', 'analysis.md');
  const resumed = fs.readFileSync(path.join(work, 'prompt-resume.txt'), 'utf8');
  assert.match(resumed, new RegExp(`^Current versions: analysis\\.md@${sha}$`, 'm'));
  assert.match(resumed, new RegExp(`^Write <!-- based-on: analysis\\.md@${sha} --> as the first line of every doc you write\\.$`, 'm'));
});

test('history: a first run on a new task dir logs no history warning', async () => {
  const { repo, runner, events } = setup();
  git(repo, 'switch', '-q', '-c', 'feature/ABC-138-x');
  const info = await runner.start({ key: 'ABC-138', title: 'x', action: 'analyze' });
  while (!events.some((e) => e.event === 'run-end')) await sleep(20);
  let log = '';
  for (let i = 0; i < 50 && !/\[runner\] exit/.test(log); i++) { log = fs.readFileSync(info.log, 'utf8'); await sleep(20); } // log stream flushes after run-end
  assert.doesNotMatch(log, /# history:/);
});

test('stale re-run: changes/<input>.diff when the doc was based on an older input', async () => {
  const { repo, runner, events } = setup();
  git(repo, 'switch', '-q', '-c', 'feature/ABC-133-x');
  const work = path.join(repo, '.agent-work', 'ABC-133');
  fs.mkdirSync(work, { recursive: true });
  ensureRepo(work);
  fs.writeFileSync(path.join(work, 'analysis.md'), 'analysis v1\n');
  const old = commitAll(work, 'run 1 · analyze · needs-human');
  fs.writeFileSync(path.join(work, 'design.md'), `<!-- based-on: analysis.md@${old} -->\n# design\n`);
  fs.writeFileSync(path.join(work, 'analysis.md'), 'analysis v2\n');

  await runner.start({ key: 'ABC-133', title: 'x', action: 'design' });
  while (!events.some((e) => e.event === 'run-end')) await sleep(20);

  const prompt = fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8');
  assert.match(prompt, /^Current versions: analysis\.md@[0-9a-f]{40}$/m);
  assert.match(prompt, /^Write <!-- based-on: analysis\.md@[0-9a-f]{40} --> as the first line of every doc you write\.$/m);
  assert.match(prompt, /^analysis\.md has changed since this doc was built on it; the diff is in \.agent-work\/ABC-133\/changes\/analysis\.md\.diff\./m);
  const patch = fs.readFileSync(path.join(work, 'changes', 'analysis.md.diff'), 'utf8');
  assert.match(patch, /^-analysis v1$/m);
  assert.match(patch, /^\+analysis v2$/m);
  assert.ok(git(work, 'log', '--format=%s').split('\n').includes('run 2 · design · needs-human'), 'n counts the previous run commit');
});

test('history: a git failure is logged in the run log, never fails the run', async () => {
  const { repo, runner, events } = setup();
  git(repo, 'switch', '-q', '-c', 'feature/ABC-134-x');
  const work = path.join(repo, '.agent-work', 'ABC-134');
  fs.mkdirSync(work, { recursive: true });
  ensureRepo(work);
  fs.writeFileSync(path.join(work, '.git', 'index.lock'), ''); // git add / commit now fail
  const info = await runner.start({ key: 'ABC-134', title: 'x', action: 'analyze' });
  while (!events.some((e) => e.event === 'run-end')) await sleep(20);
  let log = '';
  for (let i = 0; i < 50 && !/# history:/.test(log); i++) { log = fs.readFileSync(info.log, 'utf8'); await sleep(20); }
  assert.match(log, /# history: /);
  assert.equal(events.find((e) => e.event === 'run-end')?.exitCode, 0);
});

test('run-end carries promptChars and usage; usage is omitted when the harness returns none', async () => {
  const USAGE_FAKE = `
const fs = require('fs');
const key = process.argv[1];
let d = '';
process.stdin.resume();
process.stdin.on('data', (c) => d += c);
process.stdin.on('end', () => {
  fs.mkdirSync('.agent-work/' + key, { recursive: true });
  fs.writeFileSync('.agent-work/' + key + '/prompt.txt', d);
  console.log(JSON.stringify({ type: 'result', usage: { input_tokens: 11, output_tokens: 22, cache_read_input_tokens: 33 } }));
});`;
  const withUsage = setup({ harness: 'claude', commandFor: () => ({ cmd: process.execPath, args: ['-e', USAGE_FAKE, 'ABC-601'] }) });
  const a = await withUsage.runner.start({ key: 'ABC-601', title: 'x', action: 'analyze' });
  const endA = await withUsage.ended;
  const promptA = fs.readFileSync(path.join(a.dir, '.agent-work', 'ABC-601', 'prompt.txt'), 'utf8');
  assert.equal(endA.promptChars, promptA.length);
  assert.deepEqual(endA.usage, { input: 11, output: 22, cacheRead: 33 });

  const noUsage = setup(); // gemini: no usage()
  const b = await noUsage.runner.start({ key: 'ABC-602', title: 'x', action: 'analyze' });
  const endB = await noUsage.ended;
  const promptB = fs.readFileSync(path.join(b.dir, '.agent-work', 'ABC-602', 'prompt.txt'), 'utf8');
  assert.equal(endB.promptChars, promptB.length);
  assert.equal('usage' in endB, false);
});

test('usage: a stderr write without a newline does not corrupt the stdout JSON', async () => {
  const MIXED = `
let d = '';
process.stdin.on('data', (c) => d += c).on('end', () => {
  process.stderr.write('warning without newline');
  console.log(JSON.stringify({ type: 'result', usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3 } }));
});`;
  const { runner, ended } = setup({ harness: 'claude', commandFor: () => ({ cmd: process.execPath, args: ['-e', MIXED] }) });
  await runner.start({ key: 'ABC-603', title: 'x', action: 'analyze' });
  const end = await ended;
  assert.deepEqual(end.usage, { input: 1, output: 2, cacheRead: 3 });
});

test('log fallback: newest *.log on disk after a restart, read only, no traversal', () => {
  const { root, runner } = setup(); // never started -> lastLog empty, like after a restart
  const runs = path.join(root, '.agent-work', 'ABC-201', 'runs');
  fs.mkdirSync(path.join(runs, 'x.log'), { recursive: true });
  fs.writeFileSync(path.join(runs, '2026-01-01T00-00-00-000Z-analyze.log'), 'old');
  fs.writeFileSync(path.join(runs, '2026-01-02T00-00-00-000Z-plan.log'), 'new');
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

test('second run reuses the worktree; review of code writes diff.patch and uses the review harness', async () => {
  const { events, runner, root } = setup();
  await runner.start({ key: 'ABC-102', title: 'Filter', action: 'analyze' });
  await new Promise<void>((r) => { const t = setInterval(() => { if (!runner.isRunning('ABC-102')) { clearInterval(t); r(); } }, 50); });
  const dir = path.join(root, 'wt', 'ABC-102');
  fs.writeFileSync(path.join(dir, 'app.js'), 'console.log(2)\n');
  const info = await runner.start({ key: 'ABC-102', title: 'Filter', action: 'review', target: 'code' });
  assert.equal(info.dir, dir);
  assert.equal(info.harness, 'claude');
  assert.match(fs.readFileSync(path.join(dir, '.agent-work', 'ABC-102', 'diff.patch'), 'utf8'), /console\.log\(2\)/);
  await new Promise<void>((r) => { const t = setInterval(() => { if (!runner.isRunning('ABC-102')) { clearInterval(t); r(); } }, 50); });
  assert.equal(events.filter((e) => e.event === 'run-end').length, 2);
});

test('review diff.patch is against the merge-base: a commit added to base later is not a revert', async () => {
  const { repo, runner, root, ended } = setup();
  await runner.start({ key: 'ABC-105', title: 'Base', action: 'analyze' });
  await ended;
  const dir = path.join(root, 'wt', 'ABC-105');
  fs.writeFileSync(path.join(dir, 'app.js'), 'console.log(2)\n');
  // The base moves on after the task branch was created: its new file must not show up in the review diff.
  fs.writeFileSync(path.join(repo, 'base-only.js'), 'export {}\n');
  git(repo, 'add', 'base-only.js');
  git(repo, 'commit', '-q', '-m', 'base moves on');
  const next = new Promise<void>((r) => { const t = setInterval(() => { if (!runner.isRunning('ABC-105')) { clearInterval(t); r(); } }, 50); });
  await runner.start({ key: 'ABC-105', title: 'Base', action: 'review', target: 'code' });
  await next;
  const patch = fs.readFileSync(path.join(dir, '.agent-work', 'ABC-105', 'diff.patch'), 'utf8');
  assert.match(patch, /console\.log\(2\)/);
  assert.doesNotMatch(patch, /base-only\.js/);
});

test('main repo already on the task branch is used directly', async () => {
  const { repo, runner, ended } = setup();
  git(repo, 'switch', '-q', '-c', 'feature/ABC-103-x');
  assert.equal((await runner.start({ key: 'ABC-103', title: 'x', action: 'plan' })).dir, repo);
  await ended;
});

test('rejects bad keys, unknown actions and concurrent runs; failed agent ends without status', async () => {
  const { runner, ended } = setup();
  await assert.rejects(runner.start({ key: 'abc; rm -rf /', title: 'x', action: 'analyze' }), /không hợp lệ/);
  await assert.rejects(runner.start({ key: 'ABC-104', title: 'x', action: 'push-to-prod' }), /danh sách cho phép/);
  process.env.FAKE_FAIL = '1';
  try {
    await runner.start({ key: 'ABC-104', title: 'x', action: 'analyze' });
    await assert.rejects(runner.start({ key: 'ABC-104', title: 'x', action: 'analyze' }), /đang có agent chạy/);
    const end = await ended;
    assert.equal(end.exitCode, 3);
    assert.equal(end.status, undefined);
    assert.equal(end.limit, undefined, 'plain failure is not a usage limit');
    assert.equal(end.failReason, 'Agent thoát với mã 3');
    assert.equal(end.failHint, undefined);
    assert.deepEqual(end.steps, []);
  } finally {
    delete process.env.FAKE_FAIL;
  }
});

test('usageLimit matches Claude / Gemini limit text, not plain errors', () => {
  assert.deepEqual(usageLimit("You've hit your 5-hour limit · resets 2:30am (Asia/Ho_Chi_Minh)", AGENTS.get('claude')), { resets: '2:30am (Asia/Ho_Chi_Minh)' });
  assert.deepEqual(usageLimit('log\nYou’ve hit your 5-hour limit · resets 2:30am (Asia/Ho_Chi_Minh)\n', AGENTS.get('claude')), { resets: '2:30am (Asia/Ho_Chi_Minh)' });
  assert.deepEqual(usageLimit('You’ve hit your weekly limit', AGENTS.get('claude')), { resets: null });
  for (const s of ['429 Too Many Requests', 'RESOURCE_EXHAUSTED', 'Quota exceeded']) {
    assert.deepEqual(usageLimit(s, AGENTS.get('gemini')), { resets: null }, s);
    assert.equal(usageLimit(s, AGENTS.get('claude')), null, `claude: ${s} is not a limit`);
  }
  assert.equal(usageLimit('TypeError: x is undefined', AGENTS.get('gemini')), null);
});

test('a real status line wins over limit text', async () => {
  const { runner, ended } = setup();
  process.env.FAKE_LIMIT = '1';
  process.env.FAKE_LIMIT_STATUS = '1';
  try {
    await runner.start({ key: 'ABC-107', title: 'x', action: 'analyze' });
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
  const { runner, ended } = setup({ harness: 'claude' }); // claude's own limit text: only the claude adapter matches it
  process.env.FAKE_LIMIT = '1';
  try {
    await runner.start({ key: 'ABC-106', title: 'x', action: 'analyze' });
    const end = await ended;
    assert.equal(end.exitCode, 1);
    assert.deepEqual(end.limit, { resets: '2:30am (Asia/Ho_Chi_Minh)' });
    assert.equal(end.status, undefined);
    assert.equal(end.failReason, 'Hết quota harness — reset 2:30am (Asia/Ho_Chi_Minh)');
  } finally {
    delete process.env.FAKE_LIMIT;
  }
});

test('config: Claude Code by default, review reuses the main harness unless set', () => {
  assert.equal(runnerConfigFromEnv({}), null, 'runner off without RUNNER_REPO');
  const home = runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app' })!;
  assert.deepEqual([home.harness, home.reviewHarness], ['claude', 'claude']);
  assert.deepEqual(home.extraTools, []);
  assert.deepEqual(runnerConfigFromEnv({ RUNNER_REPO: '/x', RUNNER_EXTRA_TOOLS: ' Bash(npm test *) ,WebFetch,' })!.extraTools, ['Bash(npm test *)', 'WebFetch']);
  assert.equal(home.opencodeAuto, false, 'RUNNER_OPENCODE_AUTO is off unless set to 1');
  assert.equal(runnerConfigFromEnv({ RUNNER_REPO: '/x', RUNNER_OPENCODE_AUTO: '1' })!.opencodeAuto, true);
  const work = runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app', RUNNER_HARNESS: 'gemini' })!;
  assert.deepEqual([work.harness, work.reviewHarness], ['gemini', 'gemini']);
  assert.equal(runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app', RUNNER_HARNESS: 'gemini', RUNNER_REVIEW_HARNESS: 'claude' })!.reviewHarness, 'claude');
});

test('claude session flags go before the variadic flags; gemini ignores the session', () => {
  const base = ['-p', 'Follow the instructions given on stdin exactly.', '--permission-mode', 'acceptEdits', '--output-format', 'json'];
  const tools = spec(harnessCommand('claude', ACTIONS.analyze, 'linux')).args.slice(6);
  assert.deepEqual(spec(harnessCommand('claude', ACTIONS.analyze, 'linux', { id: ID, resume: false })).args, [...base, '--session-id', ID, ...tools]);
  assert.deepEqual(spec(harnessCommand('claude', ACTIONS.analyze, 'linux', { id: ID, resume: true })).args, [...base, '--resume', ID, ...tools]);
  assert.deepEqual(spec(harnessCommand('claude', ACTIONS['test-checklist'], 'linux', null)).args.slice(0, 6), base);
  for (const p of ['win32', 'linux'] as const) assert.deepEqual(harnessCommand('gemini', ACTIONS.analyze, p, { id: ID, resume: true }), harnessCommand('gemini', ACTIONS.analyze, p));
});

test('session: new on first run, resumed on re-run (same id), "new" forces a fresh one', async () => {
  const s = sessionSetup();
  const r1 = await s.run('analyze');
  assert.equal(s.calls[0]?.resume, false);
  assert.match(s.calls[0]?.id ?? '', UUID_RE);
  assert.equal(s.read().analyze.id, s.calls[0]?.id);
  assert.equal(s.read().analyze.harness, 'claude');
  assert.deepEqual(r1.info.session, { id: s.calls[0]?.id, resumed: false });
  assert.match(r1.log, new RegExp(`# session: ${s.calls[0]?.id} \\(new\\)`));
  const at1 = s.read().analyze.at;

  await new Promise((r) => setTimeout(r, 5));
  const r2 = await s.run('analyze', 'continue');
  assert.deepEqual(s.calls[1], { id: s.calls[0]?.id, resume: true });
  assert.equal(s.read().analyze.id, s.calls[0]?.id, 'resume keeps the id');
  assert.notEqual(s.read().analyze.at, at1, 'resume refreshes at');
  assert.match(r2.log, /\(resumed\)/);
  assert.match(r2.log, /ok resume/);

  await s.run('analyze', 'new');
  assert.equal(s.calls[2]?.resume, false);
  assert.notEqual(s.calls[2]?.id, s.calls[0]?.id);
  assert.equal(s.read().analyze.id, s.calls[2]?.id);
  assert.equal(fs.existsSync(s.file + '.tmp'), false, 'tmp file renamed away');
});

// Saves the prompt it got on stdin; argv = [mode, key].
const PROMPT_FAKE = `
const fs=require('fs');const path=require('path');const [,mode,key]=process.argv;
let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{
  const dir=path.join('.agent-work',key);fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'prompt-'+mode+'.txt'),d);
});`;

test('prompt: a fresh run references SKILL.md; a resumed run sends only the note; promptChars is the length actually sent', async () => {
  const calls: (Session | null)[] = [];
  const commandFor: CommandFor = (h, action, platform, s) => {
    calls.push(s);
    return { cmd: process.execPath, args: ['-e', PROMPT_FAKE, s && s.resume ? 'resume' : 'fresh', 'ABC-305'] };
  };
  const { repo, runner, events } = setup({ harness: 'claude', commandFor });
  git(repo, 'switch', '-q', '-c', 'feature/ABC-305-x');
  const work = path.join(repo, '.agent-work', 'ABC-305');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'sessions.json'), JSON.stringify({ analyze: { harness: 'claude', id: ID } }));
  const read = (mode: string) => fs.readFileSync(path.join(work, `prompt-${mode}.txt`), 'utf8');
  const ends = () => events.filter((e) => e.event === 'run-end').length;
  const lastEnd = () => events.filter((e) => e.event === 'run-end').at(-1);
  const run = async (session?: string) => {
    const n = ends();
    await runner.start({ key: 'ABC-305', title: 'x', action: 'analyze', note: 'Chỉ sửa UI', session });
    while (ends() === n) await new Promise((r) => setTimeout(r, 20));
  };
  await run();
  assert.equal(calls[0]?.resume, true);
  const resumed = read('resume');
  assert.equal(resumed.split('\n')[0], 'You are running headless: no human can answer questions during this run. Record open questions in your output files instead.');
  assert.match(resumed, /^Progress \(Work Monitor\): .*\.agent-work\/ABC-305\/progress\.jsonl\./m);
  assert.match(resumed, /^Note from the human:\nChỉ sửa UI$/m);
  assert.equal(lastEnd()?.promptChars, resumed.length, 'the resumed prompt length, not the fresh one');
  await run('new');
  assert.equal(calls[1]?.resume, false);
  assert.match(read('fresh'), /Follow the skill instructions in .*requirement-analyzer[\\/]SKILL\.md\. Read it first\./);
  assert.equal(lastEnd()?.promptChars, read('fresh').length);
});

test('opencode resume: the prompt keeps the task key and skill pointer, never the skill text', async () => {
  const commandFor: CommandFor = (h, action, platform, s) => ({ cmd: process.execPath, args: ['-e', PROMPT_FAKE, s && s.resume ? 'resume' : 'fresh', 'ABC-306'] });
  const { repo, runner, events } = setup({ harness: 'opencode', commandFor });
  git(repo, 'switch', '-q', '-c', 'feature/ABC-306-x');
  const work = path.join(repo, '.agent-work', 'ABC-306');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'sessions.json'), JSON.stringify({ analyze: { harness: 'opencode', id: SES_ID } }));
  await runner.start({ key: 'ABC-306', title: 'x', action: 'analyze' });
  while (!events.some((e) => e.event === 'run-end')) await new Promise((r) => setTimeout(r, 20));
  const prompt = fs.readFileSync(path.join(work, 'prompt-resume.txt'), 'utf8');
  assert.match(prompt, /^Task key: ABC-306$/m);
  assert.ok(prompt.includes(`Follow the skill instructions in ${path.join(SKILLS, 'requirement-analyzer', 'SKILL.md')}. Read it first.`));
  assert.doesNotMatch(prompt, /name: requirement-analyzer/, 'no skill text on resume');
  assert.equal(events.find((e) => e.event === 'run-end')?.promptChars, prompt.length);
});

test('session: corrupt file, bad id or another harness entry -> new session', async () => {
  const s = sessionSetup();
  for (const content of ['{not json', '[1]', { analyze: { harness: 'claude', id: 'x; rm -rf' } }, { analyze: { harness: 'gemini', id: ID } }]) {
    s.write(content);
    await s.run('analyze');
    const last = s.calls.at(-1);
    assert.equal(last?.resume, false, JSON.stringify(content));
    assert.notEqual(last?.id, ID);
    assert.equal(s.read().analyze.id, last?.id);
  }
});

test('session: review actions and gemini runs never save or resume', async () => {
  const s = sessionSetup();
  const saved = JSON.stringify({ review: { harness: 'claude', id: ID } });
  s.write(saved);
  for (const target of ['design', 'code']) {
    const r = await s.run('review', undefined, target);
    assert.equal(s.calls.at(-1), null, target);
    assert.equal(r.info.session, null);
    assert.doesNotMatch(r.log, /# session:/);
  }
  assert.equal(fs.readFileSync(s.file, 'utf8'), saved, 'file unchanged');

  const g = sessionSetup('ok', 'gemini');
  const r = await g.run('analyze');
  assert.equal(g.calls[0], null);
  assert.equal(r.info.session, null);
  assert.equal(fs.existsSync(g.file), false, 'no sessions.json for gemini');
});

test('session: resume "not found" re-spawns once with a new session, one run-start / run-end', async () => {
  const s = sessionSetup('notfound');
  s.write({ analyze: { harness: 'claude', id: ID } });
  const r = await s.run('analyze');
  assert.equal(s.calls.length, 2);
  assert.deepEqual(s.calls[0], { id: ID, resume: true });
  assert.equal(s.calls[1]?.resume, false);
  assert.equal(s.read().analyze.id, s.calls[1]?.id);
  assert.equal(r.end.exitCode, 0);
  assert.deepEqual(s.events.map((e) => e.event), ['run-start', 'run-end']);
  assert.match(r.log, new RegExp(`\\[runner\\] resume failed: session ${ID} not found → new session ${s.calls[1]?.id}`));
  assert.match(r.log, /ok new/);
});

test('session: other resume failures do not re-spawn', async () => {
  for (const behavior of ['other', 'midline', 'otherid']) {
    const s = sessionSetup(behavior);
    s.write({ analyze: { harness: 'claude', id: ID } });
    const r = await s.run('analyze');
    assert.equal(s.calls.length, 1, behavior);
    assert.equal(r.end.exitCode, 1, behavior);
    assert.equal(s.read().analyze.id, ID, behavior);
  }
});

test('session: cancel during the fallback child ends the run once, canceled', async (t) => {
  const s = sessionSetup('notfound-sleep');
  s.write({ analyze: { harness: 'claude', id: ID } });
  t.after(() => { if (s.runner.isRunning('ABC-301')) s.runner.cancel('ABC-301'); }); // never leave the 30 s child behind
  const done = s.run('analyze');
  while (s.calls.length < 2) await new Promise((r) => setTimeout(r, 20));
  s.runner.cancel('ABC-301');
  const { end } = await done; // waits for run-end, not a fixed sleep
  assert.equal(end.canceled, true);
  assert.equal(s.events.filter((e) => e.event === 'run-end').length, 1);
  assert.equal(s.calls.length, 2);
});

test('opencode: --auto, --agent and -s flags; session id parsed from the JSON events', () => {
  const base = ['run', '--archived', '--format', 'json'];
  assert.deepEqual(spec(harnessCommand('opencode', ACTIONS.analyze, 'linux')).args, [...base, QUERY], 'no auto, agent or session by default');
  assert.deepEqual(spec(harnessCommand('opencode', { ...ACTIONS.analyze, opencodeAuto: true }, 'linux')).args, [...base, '--auto', QUERY]);
  assert.deepEqual(spec(harnessCommand('opencode', { ...ACTIONS.analyze, agent: 'build' }, 'linux')).args, [...base, '--agent', 'build', QUERY]);
  assert.deepEqual(spec(harnessCommand('opencode', ACTIONS.analyze, 'linux', { id: SES_ID, resume: true })).args, [...base, '-s', SES_ID, QUERY]);
  assert.deepEqual(spec(harnessCommand('opencode', ACTIONS.analyze, 'linux', { id: SES_ID, resume: false })).args, [...base, QUERY], 'a new harness session gets no -s');
  assert.equal(HARNESSES.opencode?.sessionId?.('{"type":"step_start","sessionID":"ses_abc123def"}'), 'ses_abc123def');
  assert.equal(HARNESSES.opencode?.sessionId?.('TypeError: boom'), null);
});

const OC_FAKE = `
process.stdin.resume();
process.stdin.on('end', () => {
  const resumed = process.argv[1] === 'resume';
  const e = (o) => console.log(JSON.stringify(o));
  e({ type: 'step_start', sessionID: 'ses_TEST1234abcd' });
  e({ type: 'text', sessionID: 'ses_TEST1234abcd', part: { type: 'text', text: resumed ? 'resumed from opencode' : 'hello from opencode' } });
  e({ type: 'step_finish', sessionID: 'ses_TEST1234abcd' });
});`;

test('opencode: session id read from the JSON stream after the run, saved, resumed next time; log keeps the text', async () => {
  const calls: (Session | null)[] = [];
  const commandFor: CommandFor = (h, action, platform, s) => {
    calls.push(s);
    return { cmd: process.execPath, args: ['-e', OC_FAKE, s && s.resume ? 'resume' : 'new'] };
  };
  const { runner, events } = setup({ harness: 'opencode', commandFor });
  const waitEnds = async (n: number) => { while (events.filter((e) => e.event === 'run-end').length < n) await new Promise((r) => setTimeout(r, 20)); };
  const logOf = async (info: { log: string }) => {
    let log = '';
    for (let i = 0; i < 50 && !/\[runner\] exit/.test(log); i++) { log = fs.readFileSync(info.log, 'utf8'); await new Promise((r) => setTimeout(r, 20)); }
    return log;
  };

  const a = await runner.start({ key: 'ABC-403', title: 'x', action: 'analyze' });
  await waitEnds(1);
  assert.equal(calls[0], null, 'first run: no session flag');
  const file = path.join(a.dir, '.agent-work', 'ABC-403', 'sessions.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).analyze.id, SES_ID);
  const logA = await logOf(a);
  assert.match(logA, /^hello from opencode$/m);
  assert.doesNotMatch(logA, /^\{"type":"step_/m);
  assert.match(logA, new RegExp(`# session: ${SES_ID} \\(new\\)`));

  const b = await runner.start({ key: 'ABC-403', title: 'x', action: 'analyze' });
  await waitEnds(2);
  assert.deepEqual(calls[1], { id: SES_ID, resume: true });
  const logB = await logOf(b);
  assert.match(logB, /^resumed from opencode$/m);
  assert.match(logB, new RegExp(`# session: ${SES_ID} \\(resumed\\)`));
});

test('opencode: an unsafe id in sessions.json is ignored instead of reaching argv', async () => {
  const s = sessionSetup('ok', 'opencode');
  s.write({ analyze: { harness: 'opencode', id: 'ses_ok; rm -rf' } });
  await s.run('analyze');
  assert.equal(s.calls[0], null);
});

test('launch guard: a sync throw from spawn (first run) or commandFor (fallback) clears the run and logs run-end', async () => {
  // spawn: a NUL byte in argv makes child_process throw synchronously.
  const a = setup({ harness: 'claude', commandFor: () => ({ cmd: process.execPath, args: ['-e', 'x\0y'] }) });
  await a.runner.start({ key: 'ABC-302', title: 'x', action: 'analyze' });
  const endA = await a.ended;
  assert.equal(endA.exitCode, -1);
  assert.ok(endA.error);
  assert.equal(a.runner.isRunning('ABC-302'), false);
  assert.deepEqual(a.events.map((e) => e.event), ['run-start', 'run-end']);

  // commandFor: throws on the fallback call, inside the 'close' handler — must not crash the process.
  const b = setup({ harness: 'claude', commandFor: (h, action, platform, sess) => {
    if (!sess?.resume) throw new Error('boom on fallback');
    return { cmd: process.execPath, args: ['-e', SESS_FAKE, 'notfound', 'resume', sess.id] };
  } });
  git(b.repo, 'switch', '-q', '-c', 'feature/ABC-301-x');
  fs.mkdirSync(path.join(b.repo, '.agent-work', 'ABC-301'), { recursive: true });
  fs.writeFileSync(path.join(b.repo, '.agent-work', 'ABC-301', 'sessions.json'), JSON.stringify({ analyze: { harness: 'claude', id: ID } }));
  await b.runner.start({ key: 'ABC-301', title: 'x', action: 'analyze' });
  const endB = await b.ended;
  assert.equal(endB.exitCode, -1);
  assert.match(endB.error, /boom on fallback/);
  assert.equal(b.runner.isRunning('ABC-301'), false);
  assert.deepEqual(b.events.map((e) => e.event), ['run-start', 'run-end']);
});

test('resumable: only valid non-review entries for the configured harness, read only', () => {
  const { root, runner } = setup({ harness: 'claude' });
  const work = path.join(root, '.agent-work', 'ABC-401');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'sessions.json'), JSON.stringify({
    analyze: { harness: 'claude', id: ID },
    review: { harness: 'claude', id: ID },
    options: { harness: 'gemini', id: ID },
    design: { harness: 'claude', id: 'nope' },
    plan: { harness: 'claude', id: ID },
    bogus: { harness: 'claude', id: ID },
  }));
  assert.deepEqual(runner.resumable('ABC-401', root), ['analyze', 'plan']);
  assert.deepEqual(runner.resumable('../ABC-401', root), []);
  assert.deepEqual(runner.resumable('ABC-401'), []);
  assert.deepEqual(runner.resumable('ABC-402', root), []);
  assert.equal(fs.existsSync(path.join(root, '.agent-work', 'ABC-402')), false, 'read only');
  assert.deepEqual(setup().runner.resumable('ABC-401', root), [], 'gemini config');
});

test('worktreeDiff: against the merge-base, --stat first, untracked text shown as added, binary skipped (WM-9)', () => {
  const { root, repo } = tempRepo();
  const wt = path.join(root, 'wt-ABC-9');
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-9-x', wt, 'main');
  fs.writeFileSync(path.join(wt, 'app.js'), 'console.log(2)\n');
  fs.writeFileSync(path.join(wt, 'new.js'), 'const a = 1;\n');
  fs.writeFileSync(path.join(wt, 'img.bin'), Buffer.from([1, 0, 2]));
  // A later commit on main must not show up as a revert in the task diff.
  fs.writeFileSync(path.join(repo, 'later.js'), 'x\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'later');
  const d = worktreeDiff(VCS, wt, 'main');
  assert.match(d, /^app\.js \| 2 \+-/);
  assert.match(d, /\+const a = 1;$/, 'no extra + line for the final newline');
  assert.match(d, /^\+console\.log\(2\)$/m);
  assert.match(d, /^@@ -0,0 \+1,1 @@\n\+const a = 1;$/m, 'untracked files get a real hunk header');
  assert.match(d, /img\.bin[\s\S]*binary or large file, not shown/);
  assert.doesNotMatch(d, /later\.js/);
  assert.equal(worktrees(VCS, repo).get('ABC-9'), path.resolve(wt));
  assert.equal(worktrees(VCS, repo).has('ABC-1'), false);
});

test('ensureWorktree: a sibling task branch (feature/ABC-12-other) is not reused for ABC-1', () => {
  const { root, repo } = tempRepo();
  git(repo, 'branch', 'feature/ABC-12-other', 'main');
  const r = ensureWorktree(VCS, { repo, base: 'main', root: path.join(root, 'wt'), key: 'ABC-1', title: 'Login' });
  assert.notEqual(r.branch, 'feature/ABC-12-other');
  assert.match(r.branch ?? '', /^feature\/ABC-1(-|$)/);
  assert.equal(git(r.dir, 'rev-parse', '--abbrev-ref', 'HEAD'), r.branch);
  assert.equal(git(repo, 'branch', '--list', 'feature/ABC-12-other', '--format=%(refname:short)'), 'feature/ABC-12-other');
});

test('copyLocalFiles: untracked rules and skills are copied, stay out of git status, refresh on every copy', () => {
  const { root, repo } = tempRepo();
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), 'rules v1\n');
  fs.mkdirSync(path.join(repo, '.agents', 'skills', 'x'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.agents', 'skills', 'x', 'SKILL.md'), 'skill v1\n');
  const dir = path.join(root, 'wt', 'ABC-1');
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-1', dir, 'main');
  const list = ['AGENTS.md', '.agents/skills'];
  assert.deepEqual(copyLocalFiles(VCS, repo, dir, list), []);
  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), 'rules v1\n');
  assert.equal(fs.readFileSync(path.join(dir, '.agents', 'skills', 'x', 'SKILL.md'), 'utf8'), 'skill v1\n');
  assert.equal(git(dir, 'status', '--porcelain'), '', 'copies are excluded from git');
  // Second copy: no duplicate exclude line.
  assert.deepEqual(copyLocalFiles(VCS, repo, dir, list), []);
  const exclude = path.resolve(dir, git(dir, 'rev-parse', '--git-path', 'info/exclude'));
  const lines = fs.readFileSync(exclude, 'utf8').split('\n');
  assert.equal(lines.filter((l) => l === '/AGENTS.md').length, 1);
  assert.equal(lines.filter((l) => l === '/.agents/skills').length, 1);
  // Edit the source, copy again: the worktree copy is refreshed.
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), 'rules v2\n');
  assert.deepEqual(copyLocalFiles(VCS, repo, dir, list), []);
  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), 'rules v2\n');
});

test('copyLocalFiles: a tracked file is never overwritten', () => {
  const { root, repo } = tempRepo();
  const dir = path.join(root, 'wt', 'ABC-1');
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-1', dir, 'main');
  // The checkout may be CRLF (git autocrlf): compare with what git wrote, not a hard-coded ending.
  const checkedOut = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
  fs.writeFileSync(path.join(repo, 'app.js'), 'changed in main\n');
  const warn = copyLocalFiles(VCS, repo, dir, ['app.js']);
  assert.equal(warn.length, 1);
  assert.match(warn[0] ?? '', /tracked/);
  assert.equal(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), checkedOut);
});

test('copyLocalFiles: unsafe paths are refused, missing files reported, nothing copied', () => {
  const { root, repo } = tempRepo();
  const dir = path.join(root, 'wt', 'ABC-1');
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-1', dir, 'main');
  fs.writeFileSync(path.join(root, 'x'), 'outside\n');
  const warn = copyLocalFiles(VCS, repo, dir, ['../x', '/abs', '.git/config']);
  assert.equal(warn.length, 3);
  assert.ok(warn.every((w) => /must be a path inside the repo/.test(w)), warn.join('\n'));
  assert.equal(fs.existsSync(path.join(root, 'wt', 'x')), false);
  assert.equal(fs.existsSync(path.join(dir, 'config')), false);
  const missing = copyLocalFiles(VCS, repo, dir, ['nope.md']);
  assert.match(missing[0] ?? '', /not found/);
  assert.equal(fs.existsSync(path.join(dir, 'nope.md')), false);
});

test('copyLocalFiles: no-op when the task runs in the main repo', () => {
  const { repo } = tempRepo();
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), 'rules\n');
  assert.deepEqual(copyLocalFiles(VCS, repo, repo, ['AGENTS.md']), []);
});

test('config: RUNNER_LOCAL_FILES is split on any whitespace', () => {
  assert.deepEqual(runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app' })!.localFiles, []);
  assert.deepEqual(runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app', RUNNER_LOCAL_FILES: ' AGENTS.md  .gemini\t.agents/skills ' })!.localFiles, ['AGENTS.md', '.gemini', '.agents/skills']);
});

// Prints once, then sleeps until killed: a run that goes silent.
const SLEEPY = "console.log('started');setInterval(()=>{},1000);";
const sleepyCommand = () => ({ cmd: process.execPath, args: ['-e', SLEEPY] });

test('silence: no output for silentMin -> running() says silent, but the run is not killed', async (t) => {
  const { runner, ended } = setup({ commandFor: sleepyCommand, config: { silentMin: 0.01 } }); // 0.6 s
  t.after(() => { if (runner.isRunning('ABC-501')) runner.cancel('ABC-501'); });
  await runner.start({ key: 'ABC-501', title: 'x', action: 'analyze' });
  assert.equal(runner.running()[0]?.silent, false, 'not silent right after start');
  let r: { silent: boolean; lastOutputAt: string } | undefined;
  for (let i = 0; i < 100 && !(r && r.silent); i++) { await sleep(50); r = runner.running().find((x) => x.key === 'ABC-501'); }
  assert.equal(r?.silent, true, 'silent after 0.6 s without output');
  assert.equal(typeof r?.lastOutputAt, 'string');
  assert.equal(runner.isRunning('ABC-501'), true, 'warning only: still running');
  runner.cancel('ABC-501');
  const end = await ended;
  assert.equal(end.timedOut, false);
  assert.equal(end.canceled, true);
  assert.equal(end.failReason, undefined, 'a canceled run is not a failure');
});

test('hard timeout: the process tree is killed, the log says so, run-end carries timedOut', async () => {
  const { runner, ended } = setup({ commandFor: sleepyCommand, config: { timeoutMin: 0.02 } }); // 1.2 s
  await runner.start({ key: 'ABC-502', title: 'x', action: 'analyze' });
  const end = await ended;
  assert.equal(end.timedOut, true);
  assert.equal(end.canceled, false);
  assert.equal(end.failReason, 'Quá 0.02 phút, đã dừng');
  assert.equal(runner.isRunning('ABC-502'), false);
  const readLog = () => runner.logTail('ABC-502') || '';
  let log = readLog();
  for (let i = 0; i < 50 && !/quá/.test(log); i++) { await sleep(20); log = readLog(); }
  assert.match(log, /# board: quá 0\.02 phút, đã dừng/);
});

test('config: RUNNER_SILENT_MIN / RUNNER_TIMEOUT_MIN default to 10 / 60; zero, negative, NaN or empty fall back', () => {
  const base = { RUNNER_REPO: '/x/fe-app' };
  const d = runnerConfigFromEnv(base)!;
  assert.deepEqual([d.silentMin, d.timeoutMin], [10, 60]);
  const set = runnerConfigFromEnv({ ...base, RUNNER_SILENT_MIN: '2.5', RUNNER_TIMEOUT_MIN: '30' })!;
  assert.deepEqual([set.silentMin, set.timeoutMin], [2.5, 30]);
  for (const bad of ['0', '-3', 'abc', '']) {
    const c = runnerConfigFromEnv({ ...base, RUNNER_SILENT_MIN: bad, RUNNER_TIMEOUT_MIN: bad })!;
    assert.deepEqual([c.silentMin, c.timeoutMin], [10, 60], `"${bad}"`);
  }
});

test('worktreeDiffAsync: same output as worktreeDiff for tracked + untracked changes (perf)', async () => {
  const { root, repo } = tempRepo();
  const wt = path.join(root, 'wt-ABC-9');
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-9-x', wt, 'main');
  fs.writeFileSync(path.join(wt, 'app.js'), 'console.log(2)\n');
  fs.writeFileSync(path.join(wt, 'new.js'), 'const a = 1;\n');
  fs.writeFileSync(path.join(wt, 'img.bin'), Buffer.from([1, 0, 2]));
  assert.equal(await worktreeDiffAsync(VCS, wt, 'main'), worktreeDiff(VCS, wt, 'main'));
});

test('worktreeDiff: .agent-work and DIFF_IGNORE globs are hidden from stat, diff and the untracked list', () => {
  const { root, repo } = tempRepo();
  const wt = path.join(root, 'wt-ABC-8');
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-8-x', wt, 'main');
  fs.writeFileSync(path.join(wt, 'app.js'), 'console.log(3)\n');
  fs.mkdirSync(path.join(wt, '.agent-work', 'ABC-8'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.agent-work', 'ABC-8', 'diff.patch'), 'runner bookkeeping\n');
  fs.mkdirSync(path.join(wt, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(wt, 'dist', 'out.js'), 'built\n');
  fs.writeFileSync(path.join(wt, 'debug.tmp'), 'tmp\n');
  fs.writeFileSync(path.join(wt, 'src.js'), 'const b = 2;\n');
  const d = worktreeDiff(VCS, wt, 'main', ['dist', '*.tmp']);
  assert.doesNotMatch(d, /agent-work|dist|debug\.tmp/);
  assert.match(d, /app\.js \| 2 \+/);
  assert.match(d, /^\+console\.log\(3\)$/m);
  assert.match(d, /^\+const b = 2;$/m, 'a real untracked file stays');
  // Without DIFF_IGNORE only .agent-work is hidden; the globs are opt-in.
  const plain = worktreeDiff(VCS, wt, 'main');
  assert.doesNotMatch(plain, /agent-work/);
  assert.match(plain, /dist\/out\.js/);
  assert.match(plain, /debug\.tmp/);
});

test('worktreeDiffAsync: same DIFF_IGNORE filtering as worktreeDiff', async () => {
  const { root, repo } = tempRepo();
  const wt = path.join(root, 'wt-ABC-7');
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-7-x', wt, 'main');
  fs.writeFileSync(path.join(wt, 'app.js'), 'console.log(4)\n');
  fs.mkdirSync(path.join(wt, '.agent-work', 'ABC-7'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.agent-work', 'ABC-7', 'diff.patch'), 'runner bookkeeping\n');
  fs.mkdirSync(path.join(wt, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(wt, 'dist', 'out.js'), 'built\n');
  fs.writeFileSync(path.join(wt, 'src.js'), 'const c = 3;\n');
  const opts = { ignore: ['dist'] };
  assert.equal(await worktreeDiffAsync(VCS, wt, 'main', opts), worktreeDiff(VCS, wt, 'main', ['dist']));
  assert.match(await worktreeDiffAsync(VCS, wt, 'main', opts), /src\.js/);
});

test('review diff.patch: .agent-work and DIFF_IGNORE files are excluded, real changes stay', async () => {
  const { repo, root, runner, ended } = setup({ config: { diffIgnore: ['dist'] } });
  const wt = path.join(root, 'wt', 'ABC-114');
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-114-x', wt, 'main');
  fs.writeFileSync(path.join(wt, 'app.js'), 'console.log(5)\n');
  fs.mkdirSync(path.join(wt, '.agent-work', 'ABC-114'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.agent-work', 'ABC-114', 'status.jsonl'), '{"skill":"x"}\n');
  fs.mkdirSync(path.join(wt, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(wt, 'dist', 'out.js'), 'built\n');
  fs.writeFileSync(path.join(wt, 'src.js'), 'const d = 4;\n');
  await runner.start({ key: 'ABC-114', title: 'x', action: 'review', target: 'code' });
  await ended;
  const patch = fs.readFileSync(path.join(wt, '.agent-work', 'ABC-114', 'diff.patch'), 'utf8');
  assert.doesNotMatch(patch, /agent-work|dist/);
  assert.match(patch, /^\+console\.log\(5\)$/m);
  assert.match(patch, /# Untracked files \(read them directly\):\nsrc\.js/, 'untracked list uses the same rule');
});

test('peer code review: the PR diff hides DIFF_IGNORE files', async () => {
  const { repo, root, runner, ended } = setup({ config: { diffIgnore: ['dist'] } });
  const origin = path.join(root, 'origin-pr.git');
  execFileSync('git', ['init', '-q', '--bare', origin]);
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'switch', '-q', '-c', 'feature/ABC-115-pr');
  fs.mkdirSync(path.join(repo, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'dist', 'out.js'), 'built\n');
  fs.writeFileSync(path.join(repo, 'pr.js'), 'export {}\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'pr');
  git(repo, 'push', '-q', 'origin', 'feature/ABC-115-pr');
  git(repo, 'switch', '-q', 'main');
  await runner.start({ key: 'ABC-115', title: 'x', action: 'review', target: 'code', mode: 'peer', branch: 'feature/ABC-115-pr' });
  await ended;
  const patch = fs.readFileSync(path.join(repo, '.agent-work', 'ABC-115', 'diff.patch'), 'utf8');
  assert.match(patch, /pr\.js/);
  assert.doesNotMatch(patch, /dist\/out\.js/);
});

test('config: DIFF_IGNORE is comma-separated, trimmed, empty and pathspec-magic entries dropped', () => {
  assert.deepEqual(runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app' })!.diffIgnore, []);
  assert.deepEqual(runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app', DIFF_IGNORE: ' dist , **/*.map, , :(top)src' })!.diffIgnore, ['dist', '**/*.map']);
});

test('worktreeMap: cached for 5 s (injectable now), refreshed after that', () => {
  const { root, repo } = tempRepo();
  const wt = path.join(root, 'wt-ABC-9');
  let clock = 1000;
  const runner = createRunner({
    config: { repo, base: 'main', worktreeRoot: path.join(root, 'wt'), harness: 'gemini', reviewHarness: 'claude', skillsDir: SKILLS } as RunnerConfig,
    agents: AGENTS,
    vcs: VCS,
    editor: EDITOR,
    appendEvent: () => {},
    now: () => clock,
  });
  assert.equal(runner.worktreeMap().has('ABC-9'), false);
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-9-x', wt, 'main');
  clock += 4000;
  assert.equal(runner.worktreeMap().has('ABC-9'), false, 'still the cached map within 5 s');
  clock += 1001;
  assert.equal(runner.worktreeMap().has('ABC-9'), true, 'fresh map after 5 s');
});

test('diffAsync: same text as diff; null for a task without worktree', async () => {
  const { root, repo } = tempRepo();
  const wt = path.join(root, 'wt-ABC-9');
  const runner = createRunner({
    config: { repo, base: 'main', worktreeRoot: path.join(root, 'wt'), harness: 'gemini', reviewHarness: 'claude', skillsDir: SKILLS } as RunnerConfig,
    agents: AGENTS,
    vcs: VCS,
    editor: EDITOR,
    appendEvent: () => {},
  });
  assert.equal(await runner.diffAsync('ABC-9'), null);
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-9-x', wt, 'main');
  fs.writeFileSync(path.join(wt, 'app.js'), 'console.log(3)\n');
  assert.equal(await runner.diffAsync('ABC-9'), runner.diff('ABC-9'));
  assert.equal(await runner.diffAsync('../etc'), null);
});

test('vcs.diffAsync: a git call past its timeout rejects with a readable message (Vietnamese "quá")', { skip: process.platform === 'win32' }, async () => {
  const { root, repo } = tempRepo();
  const bin = path.join(root, 'fakebin');
  fs.mkdirSync(bin);
  // Fake git that hangs; `exec` so the timeout kills the sleep itself.
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexec sleep 5\n', { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = bin + path.delimiter + oldPath;
  try {
    const started = Date.now();
    await assert.rejects(VCS.diffAsync(repo, { base: 'main', exclude: [], timeoutMs: 300 }), (e: Error) => /quá/.test(e.message));
    assert.ok(Date.now() - started < 4000, 'did not wait for the hung git');
  } finally {
    process.env.PATH = oldPath;
  }
});

test('context: the cached task context is copied into the worktree and the prompt names it', async () => {
  const ctxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-run-ctx-'));
  writeContext(ctxRoot, 'ABC-101', { description: 'Mô tả cached', comments: [], pages: [] }, new Date('2026-12-01T01:00:00Z'));
  const { events, ended, runner } = setup({ config: { contextRoot: ctxRoot }, trackerAccess: { via: 'context-files' } });
  const info = await runner.start({ key: 'ABC-101', title: 'Màn hình', action: 'analyze' });
  const end = await ended;
  assert.equal(end.exitCode, 0);
  const work = path.join(info.dir, '.agent-work', 'ABC-101');
  assert.match(fs.readFileSync(path.join(work, 'context', 'jira.md'), 'utf8'), /Mô tả cached/);
  assert.ok(fs.existsSync(path.join(work, 'context', 'index.json')));
  const prompt = fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8');
  assert.match(prompt, /Jira description, comments, sub-task descriptions\/comments and linked Confluence pages \(fetched 2026-12-01T01:00:00\.000Z\) are in \.agent-work\/ABC-101\/context\/\. Read them there\./);
  assert.equal(events.filter((e) => e.event === 'run-end').length, 1);
});

test('context: no cached folder means no prompt line and no warning', async () => {
  const ctxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-run-ctx-'));
  const { ended, runner } = setup({ config: { contextRoot: ctxRoot } });
  const info = await runner.start({ key: 'ABC-102', title: 'Trống', action: 'analyze' });
  assert.equal((await ended).exitCode, 0);
  const work = path.join(info.dir, '.agent-work', 'ABC-102');
  assert.equal(fs.existsSync(path.join(work, 'context')), false);
  assert.doesNotMatch(fs.readFileSync(path.join(work, 'prompt.txt'), 'utf8'), /Jira description, comments/);
  assert.doesNotMatch(runner.logTail('ABC-102') ?? '', /# context:/);
});

test('context: buildPrompt adds the context line only with a fetchedAt and context-files access; config carries WORK_MONITOR_CONTEXT_DIR', () => {
  const base = { skillText: 'SKILL', skillDir: '/s', action: ACTIONS.analyze, key: 'ABC-1', title: 'T', note: '', base: 'main' };
  assert.doesNotMatch(buildPrompt(base), /Jira description, comments/);
  assert.match(buildPrompt({ ...base, contextAt: '2026-12-01T01:00:00.000Z', trackerAccess: { via: 'context-files' } }), /\(fetched 2026-12-01T01:00:00\.000Z\)/);
  assert.doesNotMatch(buildPrompt({ ...base, contextAt: '2026-12-01T01:00:00.000Z', trackerAccess: { via: 'tools', tools: [], site: null } }), /Jira description, comments/);
  assert.equal(runnerConfigFromEnv({ RUNNER_REPO: '/x/fe-app', WORK_MONITOR_CONTEXT_DIR: '/c' })!.contextRoot, '/c');
});

test('context: context-files without a cache warns in the run log and the prompt says the context is missing', async () => {
  const ctxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-run-ctx-'));
  const { events, runner } = setup({ config: { contextRoot: ctxRoot }, trackerAccess: { via: 'context-files' } });
  const info = await runner.start({ key: 'ABC-103', title: 'Thiếu', action: 'analyze' });
  while (events.filter((e) => e.event === 'run-end').length < 1) await sleep(20);
  const prompt = fs.readFileSync(path.join(info.dir, '.agent-work', 'ABC-103', 'prompt.txt'), 'utf8');
  assert.match(prompt, /^The task's Jira context is not in \.agent-work\/ABC-103\/context\/ for this run\. No tracker tools are available in this run\. Write anything missing as an open question\.$/m);
  const want = '# context: no cached context — run continues without tracker files (refresh with ↻ Tài liệu)';
  let log = '';
  for (let i = 0; i < 50 && !log.includes(want); i++) { log = runner.logTail('ABC-103') ?? ''; if (!log.includes(want)) await sleep(20); }
  assert.ok(log.includes(want), log);
});

test('context: a cache older than 24h warns in the run log; a fresh cache does not; the prompt keeps the fetched time', async () => {
  const ctxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-run-ctx-'));
  const old = new Date(Date.now() - 25 * 3600_000);
  const fresh = new Date(Date.now() - 60_000);
  writeContext(ctxRoot, 'ABC-104', { description: 'Cũ', comments: [], pages: [] }, old);
  writeContext(ctxRoot, 'ABC-105', { description: 'Mới', comments: [], pages: [] }, fresh);
  const { events, runner } = setup({ config: { contextRoot: ctxRoot }, trackerAccess: { via: 'context-files' } });
  const ends = () => events.filter((e) => e.event === 'run-end').length;
  const readLog = async (key: string) => {
    let log = '';
    for (let i = 0; i < 50 && !/\[runner\] exit/.test(log); i++) { log = runner.logTail(key) ?? ''; if (!/\[runner\] exit/.test(log)) await sleep(20); }
    return log;
  };

  const oldInfo = await runner.start({ key: 'ABC-104', title: 'Cũ', action: 'analyze' });
  while (ends() < 1) await sleep(20);
  const oldPrompt = fs.readFileSync(path.join(oldInfo.dir, '.agent-work', 'ABC-104', 'prompt.txt'), 'utf8');
  assert.ok(oldPrompt.includes(`(fetched ${old.toISOString()})`), oldPrompt);
  const oldLog = await readLog('ABC-104');
  assert.ok(oldLog.includes(`# context: cached context fetched ${old.toISOString()} is older than 24h — refresh with ↻ Tài liệu if Jira changed`), oldLog);
  assert.doesNotMatch(oldLog, /no cached context/);

  const freshInfo = await runner.start({ key: 'ABC-105', title: 'Mới', action: 'analyze' });
  while (ends() < 2) await sleep(20);
  const freshPrompt = fs.readFileSync(path.join(freshInfo.dir, '.agent-work', 'ABC-105', 'prompt.txt'), 'utf8');
  assert.ok(freshPrompt.includes(`(fetched ${fresh.toISOString()})`), freshPrompt);
  const freshLog = await readLog('ABC-105');
  assert.doesNotMatch(freshLog, /# context:/);
});

test('peer design review: a cached review context with Related sections adds the implement context sentence', async () => {
  const ctxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-run-ctx-'));
  writeContext(ctxRoot, 'ABC-160', {
    description: 'Review task',
    comments: [],
    pages: [],
    subtasks: [{ key: 'ABC-159', label: 'Implement task', kind: 'related', description: 'Implement đầy đủ', comments: [], error: null }],
  });
  const { repo, runner, events } = setup({ config: { contextRoot: ctxRoot }, docSource: fakeDocSource({}) });
  const implement = { key: 'ABC-159', what: 'SSO', why: 'Users need it', analyze: 'Use OIDC' };
  await runner.start({ key: 'ABC-160', title: 'x', action: 'review', target: 'design', mode: 'peer', implement });
  while (events.filter((e) => e.event === 'run-end').length < 1) await sleep(20);
  const prompt = fs.readFileSync(path.join(repo, '.agent-work', 'ABC-160', 'prompt.txt'), 'utf8');
  assert.match(prompt, /^The linked implement task ABC-159 is summarized in \.agent-work\/ABC-160\/implement-task\.md \(its Analyze sub-task's What\/Why\/Analyze\)\. Its full description, comments, sub-tasks and linked pages are in \.agent-work\/ABC-160\/context\/ under the Related sections\.$/m);
});

test('peer design review: a cached review context without Related sections does not add the implement context sentence', async () => {
  const ctxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-run-ctx-'));
  writeContext(ctxRoot, 'ABC-162', {
    description: 'Review task',
    comments: [],
    pages: [],
    subtasks: [{ key: 'ABC-163', label: 'Implement task', description: 'Không phải Related', comments: [], error: null }],
  });
  const { repo, runner, events } = setup({ config: { contextRoot: ctxRoot } });
  const implement = { key: 'ABC-161', what: 'SSO', why: 'Users need it', analyze: 'Use OIDC' };
  await runner.start({ key: 'ABC-162', title: 'x', action: 'review', target: 'design', mode: 'peer', implement });
  while (events.filter((e) => e.event === 'run-end').length < 1) await sleep(20);
  const prompt = fs.readFileSync(path.join(repo, '.agent-work', 'ABC-162', 'prompt.txt'), 'utf8');
  assert.match(prompt, /^The linked implement task ABC-161 is summarized in \.agent-work\/ABC-162\/implement-task\.md \(its Analyze sub-task's What\/Why\/Analyze\)\.$/m);
  assert.doesNotMatch(prompt, /under the Related sections/);
});

test('peer design review: only the exact Related Implement heading for the linked key adds the implement context sentence', async () => {
  const ctxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-run-ctx-'));
  writeContext(ctxRoot, 'ABC-164', {
    description: 'Review task\n## Related work\n## Related Implement task · ABC-999',
    comments: [
      { author: 'A', created: '2026-11-30T09:00:00+07:00', body: '## Related Implement task · ABC-998\n## Related work' },
    ],
    pages: [],
    subtasks: [],
  });
  const { repo, runner, events } = setup({ config: { contextRoot: ctxRoot } });
  const implement = { key: 'ABC-165', what: 'SSO', why: 'Users need it', analyze: 'Use OIDC' };
  await runner.start({ key: 'ABC-164', title: 'x', action: 'review', target: 'design', mode: 'peer', implement });
  while (events.filter((e) => e.event === 'run-end').length < 1) await sleep(20);
  const prompt = fs.readFileSync(path.join(repo, '.agent-work', 'ABC-164', 'prompt.txt'), 'utf8');
  assert.match(prompt, /^The linked implement task ABC-165 is summarized in \.agent-work\/ABC-164\/implement-task\.md \(its Analyze sub-task's What\/Why\/Analyze\)\.$/m);
  assert.doesNotMatch(prompt, /under the Related sections/);
});
