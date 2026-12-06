import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { freePort } from '../../test/free-port.js';
import { branchCandidates } from '../src/agents/pr-branch.ts';
import { noneCodeHost } from '../src/services/code-host/none.ts';
import { gitCli } from '../src/services/vcs/git-cli.ts';

const SERVER = path.join(import.meta.dirname, '..', '..', 'server.js');
// Needed once server.js loads TypeScript modules (V2+); harmless before.
const NODE_FLAGS = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'];
const VCS = gitCli();
const hostFor = (repo: string) => noneCodeHost(VCS, repo);
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

// A temp repo whose origin is a bare repo with the given branches, all pointing at one commit.
function tempRemote(branches: string[]) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wm-branch-')));
  const origin = path.join(root, 'origin.git');
  const work = path.join(root, 'work');
  execFileSync('git', ['init', '-q', '--bare', origin]);
  fs.mkdirSync(work);
  git(work, 'init', '-q', '-b', 'main');
  git(work, 'config', 'user.email', 't@t');
  git(work, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(work, 'a.txt'), 'a\n');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'init');
  const sha = git(work, 'rev-parse', 'HEAD');
  for (const b of branches) git(work, 'push', '-q', origin, `${sha}:refs/heads/${b}`);
  // The board's repo: one commit, origin configured, no branches of its own needed.
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  git(repo, 'remote', 'add', 'origin', origin);
  return { root, repo };
}

test('branchCandidates: origin branches containing the key, case-insensitive, sorted', async () => {
  const { repo } = tempRemote(['feature/ABC-095-dark-mode', 'fix/abc-095-x', 'main', 'feature/ABC-096-other']);
  assert.deepEqual(await branchCandidates(hostFor(repo), 'ABC-095'), { branches: ['feature/ABC-095-dark-mode', 'fix/abc-095-x'], error: null });
  assert.deepEqual(await branchCandidates(hostFor(repo), 'abc-095'), { branches: ['feature/ABC-095-dark-mode', 'fix/abc-095-x'], error: null });
  assert.deepEqual(await branchCandidates(hostFor(repo), 'ABC-999'), { branches: [], error: null });
  assert.deepEqual(await branchCandidates(hostFor(repo), null), { branches: [], error: null });
});

test('branchCandidates: at most 10 branches', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `feature/ABC-200-${String(i + 1).padStart(2, '0')}`);
  const { repo } = tempRemote(['main', ...names]);
  const { branches, error } = await branchCandidates(hostFor(repo), 'ABC-200');
  assert.equal(error, null);
  assert.deepEqual(branches, [...names].sort().slice(0, 10));
});

test('branchCandidates: no origin is a readable error, not a throw', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-branch-'));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  const out = await branchCandidates(hostFor(repo), 'ABC-095');
  assert.deepEqual(out.branches, []);
  assert.match(String(out.error), /git ls-remote lỗi: .*origin/);
});

// Spawned board server: the route reads the review card from the mock sprint and asks its repo's origin.
async function waitForCard(base: string, child: ChildProcess, key: string) {
  const deadline = Date.now() + 10000;
  let last = '';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) assert.fail(`server exited (${child.exitCode}) before card ${key} appeared`);
    try {
      const res = await fetch(`${base}/api/state`);
      if (res.ok) {
        const card = ((await res.json()) as { cards: Array<{ key: string }> }).cards.find((c) => c.key === key);
        if (card) return card;
      } else last = `HTTP ${res.status}`;
    } catch (e) {
      last = (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`card ${key} did not appear within 10 s (${last})`);
}

// Spawned board server on a fresh port with its own events/context files; extra env wins (e.g. JIRA_MOCK_FILE).
async function startBoard(t: TestContext, root: string, repo: string, extra: Record<string, string> = {}): Promise<{ base: string; child: ChildProcess }> {
  const events = path.join(root, 'events.jsonl');
  fs.writeFileSync(events, '');
  const port = await freePort();
  const env = {
    ...process.env,
    WORK_MONITOR_PORT: String(port),
    WORK_MONITOR_EVENTS: events,
    WORK_MONITOR_CONTEXT_DIR: path.join(root, 'ctx'),
    WORK_MONITOR_WEB_DIST: path.join(root, 'dist'),
    TRACKER: 'mock',
    JIRA_MOCK_FILE: '',
    RUNNER_REPO: repo,
    RUNNER_AGENTS_FILE: path.join(root, 'agents.json'),
    ...extra,
  };
  const child = spawn(process.execPath, [...NODE_FLAGS, SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  return { base: `http://127.0.0.1:${port}`, child };
}

const branchReply = async (base: string, key: string): Promise<[number, Record<string, unknown>]> => {
  const res = await fetch(`${base}/api/pr-branches?key=${encodeURIComponent(key)}`);
  return [res.status, await res.json() as Record<string, unknown>];
};

test('GET /api/pr-branches: review card -> implement key + branches; 404 unknown, 400 non-review', async (t) => {
  const { root, repo } = tempRemote(['feature/ABC-095-dark-mode', 'fix/abc-095-x', 'main']);
  const { base, child } = await startBoard(t, root, repo);
  await waitForCard(base, child, 'ABC-112');

  assert.deepEqual(await branchReply(base, 'ABC-112'), [200, { ok: true, key: 'ABC-095', branches: ['feature/ABC-095-dark-mode', 'fix/abc-095-x'], error: null }]);
  const [unknownStatus, unknownBody] = await branchReply(base, 'ABC-999');
  assert.equal(unknownStatus, 404);
  assert.equal(unknownBody.ok, false);
  const [taskStatus, taskBody] = await branchReply(base, 'ABC-101');
  assert.equal(taskStatus, 400);
  assert.equal(taskBody.ok, false);
});

test('GET /api/pr-branches: a review card without a relates-to link -> empty list and the reason', async (t) => {
  const { root, repo } = tempRemote(['feature/ABC-095-dark-mode', 'main']);
  const sprint = path.join(root, 'sprint.json');
  fs.writeFileSync(sprint, JSON.stringify({
    sprint: null,
    issues: [
      { key: 'ABC-110', summary: 'Review ABC-090 Upload avatar', subtask: false, statusCategory: 'indeterminate' },
      { key: 'ABC-112', summary: 'Review Implement — ABC-095 Dark mode', subtask: true, statusCategory: 'new', parentKey: 'ABC-110' },
    ],
  }));
  const { base, child } = await startBoard(t, root, repo, { JIRA_MOCK_FILE: sprint });
  await waitForCard(base, child, 'ABC-112');

  assert.deepEqual(await branchReply(base, 'ABC-112'), [200, {
    ok: true,
    key: null,
    branches: [],
    error: null,
    reason: 'Thẻ review chưa có liên kết relates to tới task implement',
  }]);
});

// A fake gh on PATH for the spawned board: `pr view` answers from the config, everything else exits 0.
function fakeGh(root: string, replies: Record<string, { stdout?: string; stderr?: string; exit?: number }>): Record<string, string> {
  const bin = path.join(root, 'fakebin');
  fs.mkdirSync(bin, { recursive: true });
  const script = path.join(root, 'fake-gh.js');
  fs.writeFileSync(script, [
    "const fs = require('node:fs');",
    'const cfg = JSON.parse(fs.readFileSync(process.env.FAKE_GH_CONFIG, "utf8"));',
    'const args = process.argv.slice(2);',
    'const kind = args[0] === "pr" && args[1] === "view" ? "view" : args[0] === "repo" ? "repo" : args[0] === "api" ? "api" : "other";',
    'const reply = cfg[kind] || {};',
    'if (reply.stdout) process.stdout.write(reply.stdout);',
    'if (reply.stderr) process.stderr.write(reply.stderr);',
    'process.exit(reply.exit || 0);',
  ].join('\n'));
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nexec node "${script}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'gh.cmd'), `@node "${script}" %*\r\n@exit /b %ERRORLEVEL%\r\n`);
  const config = path.join(root, 'gh-config.json');
  fs.writeFileSync(config, JSON.stringify(replies));
  return { CODE_HOST: 'gh', FAKE_GH_CONFIG: config, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` };
}

const PR_VIEW = {
  number: 95,
  title: 'Dark mode',
  headRefName: 'feature/ABC-095-dark-mode',
  baseRefName: 'main',
  url: 'https://github.com/acme/app/pull/95',
  author: { login: 'alice' },
  isDraft: false,
  headRefOid: 'a'.repeat(40),
};

test('GET /api/review-pr: the PR of a code review card; a gh error comes back as text', async (t) => {
  const { root, repo } = tempRemote(['main']);
  const env = fakeGh(root, { view: { stdout: JSON.stringify(PR_VIEW) } });
  const { base, child } = await startBoard(t, root, repo, env);
  await waitForCard(base, child, 'ABC-112');
  const reply = async (key: string): Promise<[number, Record<string, unknown>]> => {
    const res = await fetch(`${base}/api/review-pr?key=${encodeURIComponent(key)}`);
    return [res.status, await res.json() as Record<string, unknown>];
  };

  assert.deepEqual(await reply('ABC-112'), [200, {
    ok: true,
    pr: { number: 95, title: 'Dark mode', head: 'feature/ABC-095-dark-mode', headSha: 'a'.repeat(40), url: 'https://github.com/acme/app/pull/95' },
    error: null,
  }]);
  fs.writeFileSync(env.FAKE_GH_CONFIG as string, JSON.stringify({ view: { exit: 1, stderr: 'gh: boom\n' } }));
  assert.deepEqual(await reply('ABC-112'), [200, { ok: true, pr: null, error: 'gh: boom' }]);
  assert.deepEqual(await reply('ABC-118'), [200, { ok: true, pr: null, error: 'Thẻ review chưa có link PR' }]);
  assert.equal((await reply('ABC-999'))[0], 404);
  assert.equal((await reply('ABC-101'))[0], 400);
});

test('a Done review card loses its review worktree on the next state build', async (t) => {
  const { root, repo } = tempRemote(['main']);
  const sprint = path.join(root, 'sprint.json');
  fs.writeFileSync(sprint, JSON.stringify({
    sprint: null,
    issues: [
      { key: 'ABC-110', summary: 'Review ABC-095 Dark mode', subtask: false, statusCategory: 'indeterminate' },
      { key: 'ABC-112', summary: 'Review Code — ABC-095 Dark mode', subtask: true, statusCategory: 'done', parentKey: 'ABC-110', links: [{ type: 'Relates', key: 'ABC-095' }] },
    ],
  }));
  // The runner's default worktree root is <repo>-worktrees next to the repo (RUNNER_WORKTREE_ROOT unset here).
  const dir = path.join(root, 'repo-worktrees', 'review-ABC-112');
  git(repo, 'worktree', 'add', '-q', '--detach', dir, 'main');
  assert.equal(fs.existsSync(dir), true);

  const { base, child } = await startBoard(t, root, repo, { JIRA_MOCK_FILE: sprint });
  await waitForCard(base, child, 'ABC-112');
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && fs.existsSync(dir)) await new Promise((r) => setTimeout(r, 50));
  assert.equal(fs.existsSync(dir), false, 'the review worktree is removed once the review is Done');
});
