import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codeHostKindFromEnv } from '../src/config.ts';
import { ServiceError } from '../src/ports/errors.ts';
import type { PullRequest } from '../src/ports/code-host.ts';
import type { Vcs } from '../src/ports/vcs.ts';
import { ghCodeHost } from '../src/services/code-host/gh.ts';
import { noneCodeHost } from '../src/services/code-host/none.ts';

const isServiceError = (code: string) => (e: unknown): boolean => e instanceof ServiceError && e.code === code;

// The fake gh reads its reply from FAKE_GH_CONFIG and logs every call (args + cwd), so the test can
// check both the output mapping and the exact command line. Same idea as e2e's fake claude.
const FAKE_GH_JS = `
const fs = require('node:fs');
const path = require('node:path');
const cfg = JSON.parse(fs.readFileSync(process.env.FAKE_GH_CONFIG, 'utf8'));
const args = process.argv.slice(2);
const api = args[0] === 'api';
const kind = args[0] === 'pr' && args[1] === 'list' ? 'list'
  : args[0] === 'pr' && args[1] === 'diff' ? 'diff'
  : args[0] === 'pr' && args[1] === 'view' ? 'view'
  : args[0] === 'repo' ? 'repo'
  : api ? (args[1] === 'user' ? 'user' : args[1].includes('/reviews') ? 'review' : args[1].includes('/issues/') ? 'issue' : 'inline')
  : 'auth';
const input = fs.readFileSync(0, 'utf8'); // runProcess always closes stdin, so this never waits
fs.appendFileSync(path.join(path.dirname(process.env.FAKE_GH_CONFIG), 'calls.jsonl'), JSON.stringify({ args, cwd: process.cwd(), input }) + '\\n');
const reply = cfg[kind] || {};
if (reply.stdout) process.stdout.write(reply.stdout);
if (reply.stderr) process.stderr.write(reply.stderr);
process.exit(reply.exit || 0);
`;

interface Reply {
  exit?: number;
  stdout?: string;
  stderr?: string;
}
interface FakeGh {
  repo: string;
  calls: () => { args: string[]; cwd: string; input: string }[];
}

function fakeGh(t: TestContext, replies: Partial<Record<'auth' | 'list' | 'diff' | 'view' | 'repo' | 'user' | 'inline' | 'review' | 'issue', Reply>>): FakeGh {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wm-code-host-')));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const script = path.join(root, 'fake-gh.js');
  fs.writeFileSync(script, FAKE_GH_JS);
  const configPath = path.join(root, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify(replies));
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nexec node "${script}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'gh.cmd'), `@node "${script}" %*\r\n@exit /b %ERRORLEVEL%\r\n`);
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  const old = { PATH: process.env.PATH, FAKE_GH_CONFIG: process.env.FAKE_GH_CONFIG };
  process.env.PATH = `${bin}${path.delimiter}${old.PATH ?? ''}`;
  process.env.FAKE_GH_CONFIG = configPath;
  t.after(() => {
    if (old.PATH === undefined) delete process.env.PATH; else process.env.PATH = old.PATH;
    if (old.FAKE_GH_CONFIG === undefined) delete process.env.FAKE_GH_CONFIG; else process.env.FAKE_GH_CONFIG = old.FAKE_GH_CONFIG;
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    repo,
    calls: () => {
      const file = path.join(root, 'calls.jsonl');
      if (!fs.existsSync(file)) return [];
      return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { args: string[]; cwd: string; input: string });
    },
  };
}

const PRS: PullRequest[] = [
  { number: 12, title: 'Dark mode', head: 'feature/ABC-095-dark-mode', base: 'main', url: 'https://github.com/acme/repo/pull/12', author: 'alice', draft: false },
  { number: 13, title: 'Lower', head: 'fix/abc-095-x', base: 'develop', url: 'https://github.com/acme/repo/pull/13', author: 'bob', draft: true },
  { number: 14, title: 'Other', head: 'feature/ABC-096-other', base: 'main', url: 'https://github.com/acme/repo/pull/14', author: 'carol', draft: false },
];

// gh's JSON: same PullRequests, in the gh field names (headRefName, author.login, isDraft).
const ghList = (prs: PullRequest[]): string => JSON.stringify(prs.map((p) => ({
  number: p.number,
  title: p.title,
  headRefName: p.head,
  baseRefName: p.base,
  url: p.url,
  author: { login: p.author },
  isDraft: p.draft,
})));

test('gh: list maps gh fields and filters by head substring in code; it runs in the repo dir', async (t) => {
  const gh = fakeGh(t, { auth: { exit: 0 }, list: { stdout: ghList(PRS) } });
  const host = ghCodeHost({ repo: gh.repo });
  assert.deepEqual(await host.available(), { ok: true });
  assert.deepEqual(await host.pullRequests({ head: 'abc-095' }), PRS.slice(0, 2));
  assert.deepEqual(await host.pullRequests({ head: 'ABC-999' }), []);
  const list = gh.calls().find((c) => c.args[1] === 'list');
  assert.ok(list, 'gh pr list was called');
  assert.deepEqual(list.args.slice(0, 5), ['pr', 'list', '--state', 'open', '--json']);
  assert.deepEqual(list.args.slice(-2), ['--limit', '100']);
  assert.equal(path.resolve(list.cwd), path.resolve(gh.repo));
});

test('gh: reviewRequested and author become --search / --author', async (t) => {
  const gh = fakeGh(t, { auth: { exit: 0 }, list: { stdout: '[]' } });
  const host = ghCodeHost({ repo: gh.repo });
  await host.pullRequests({ reviewRequested: true });
  await host.pullRequests({ author: '@me' });
  const lists = gh.calls().filter((c) => c.args[1] === 'list');
  assert.deepEqual(lists[0]?.args.slice(-2), ['--search', 'review-requested:@me']);
  assert.deepEqual(lists[1]?.args.slice(-2), ['--author', '@me']);
});

test('gh: a logged-out gh fails available() and maps an auth failure', async (t) => {
  const gh = fakeGh(t, {
    auth: { exit: 1, stderr: 'You are not logged into any GitHub hosts. Run gh auth login.\n' },
    list: { exit: 1, stderr: 'gh: To use GitHub CLI, run gh auth login\n' },
  });
  const host = ghCodeHost({ repo: gh.repo });
  const available = await host.available();
  assert.equal(available.ok, false);
  if (available.ok) assert.fail('gh reported a missing login as available');
  assert.match(available.reason, /login/);
  await assert.rejects(host.pullRequests({}), isServiceError('auth'));
});

test('gh: bad JSON or a malformed entry is bad-output', async (t) => {
  const gh = fakeGh(t, { auth: { exit: 0 }, list: { stdout: 'not json' } });
  const host = ghCodeHost({ repo: gh.repo });
  await assert.rejects(host.pullRequests({}), isServiceError('bad-output'));
  fs.writeFileSync(path.join(path.dirname(gh.repo), 'config.json'), JSON.stringify({ list: { stdout: JSON.stringify([{ number: 1 }]) } }));
  await assert.rejects(host.pullRequests({}), isServiceError('bad-output'));
});

test('gh: pullRequestDiff runs gh pr diff N and returns the patch', async (t) => {
  const gh = fakeGh(t, { diff: { stdout: 'diff --git a/a b/a\n' } });
  const host = ghCodeHost({ repo: gh.repo });
  assert.equal(await host.pullRequestDiff(7), 'diff --git a/a b/a\n');
  const call = gh.calls().find((c) => c.args[0] === 'pr' && c.args[1] === 'diff');
  assert.deepEqual(call?.args, ['pr', 'diff', '7']);
});

// One PR in the gh `pr view` JSON shape: headRefOid carries the head commit.
const VIEWED: PullRequest & { headSha: string } = { ...PRS[0]!, headSha: 'a'.repeat(40) };
const ghView = (p: PullRequest & { headSha: string }): string => JSON.stringify({
  number: p.number,
  title: p.title,
  headRefName: p.head,
  baseRefName: p.base,
  url: p.url,
  author: { login: p.author },
  isDraft: p.draft,
  headRefOid: p.headSha,
});

test('gh: pullRequest reads one PR by URL and keeps its head sha', async (t) => {
  const gh = fakeGh(t, { view: { stdout: ghView(VIEWED) } });
  const host = ghCodeHost({ repo: gh.repo });
  assert.deepEqual(await host.pullRequest('https://github.com/acme/repo/pull/12'), VIEWED);
  const call = gh.calls().find((c) => c.args[1] === 'view');
  assert.deepEqual(call?.args, ['pr', 'view', 'https://github.com/acme/repo/pull/12', '--json', 'number,title,headRefName,baseRefName,url,author,isDraft,headRefOid']);
  assert.equal(path.resolve(call?.cwd ?? ''), path.resolve(gh.repo));
  const before = gh.calls().length;
  await assert.rejects(host.pullRequest('--help'), isServiceError('failed'), 'a flag is not a PR');
  assert.equal(gh.calls().length, before, 'nothing ran for a bad target');
});

test('gh: pullRequest without a head sha, or with a malformed answer, is bad-output', async (t) => {
  const gh = fakeGh(t, { view: { stdout: JSON.stringify({ ...JSON.parse(ghView(VIEWED)), headRefOid: null }) } });
  const host = ghCodeHost({ repo: gh.repo });
  await assert.rejects(host.pullRequest(12), isServiceError('bad-output'));
  fs.writeFileSync(path.join(path.dirname(gh.repo), 'config.json'), JSON.stringify({ view: { stdout: 'not json' } }));
  await assert.rejects(host.pullRequest(12), isServiceError('bad-output'));
});

// The three comment endpoints: inline review comments, review bodies and issue comments.
const INLINE_COMMENT = { user: { login: 'bob' }, path: 'src/app.ts', line: 12, body: 'Rename this.', created_at: '2026-12-01T10:00:00Z' };
const REVIEW_COMMENT = { user: { login: 'carol' }, body: 'Overall fine.', created_at: '2026-12-01T11:00:00Z' };
const EMPTY_REVIEW = { user: { login: 'carol' }, body: '   ', created_at: '2026-12-01T11:30:00Z' };
const ISSUE_COMMENT = { user: { login: 'alice' }, body: 'Thanks!', created_at: '2026-12-01T09:00:00Z' };

test('gh: pullRequestComments merges inline, review and issue comments, oldest first', async (t) => {
  const gh = fakeGh(t, {
    repo: { stdout: JSON.stringify({ nameWithOwner: 'acme/repo' }) },
    inline: { stdout: JSON.stringify([INLINE_COMMENT]) },
    review: { stdout: JSON.stringify([REVIEW_COMMENT, EMPTY_REVIEW]) },
    issue: { stdout: JSON.stringify([ISSUE_COMMENT]) },
  });
  const host = ghCodeHost({ repo: gh.repo });
  assert.deepEqual(await host.pullRequestComments(12), [
    { author: 'alice', path: null, line: null, body: 'Thanks!', createdAt: '2026-12-01T09:00:00Z', kind: 'issue' },
    { author: 'bob', path: 'src/app.ts', line: 12, body: 'Rename this.', createdAt: '2026-12-01T10:00:00Z', kind: 'inline' },
    { author: 'carol', path: null, line: null, body: 'Overall fine.', createdAt: '2026-12-01T11:00:00Z', kind: 'review' },
  ], 'a review with no body is skipped');
  const calls = gh.calls();
  assert.deepEqual(calls.find((c) => c.args[0] === 'repo')?.args, ['repo', 'view', '--json', 'nameWithOwner']);
  assert.deepEqual(calls.filter((c) => c.args[0] === 'api').map((c) => c.args[1]).sort(), [
    'repos/acme/repo/issues/12/comments',
    'repos/acme/repo/pulls/12/comments',
    'repos/acme/repo/pulls/12/reviews',
  ]);
  assert.equal(calls.filter((c) => c.args[0] === 'repo').length, 1, 'owner/repo is read once and kept');
});

test('gh: viewer reads the signed-in login with gh api user, once; an empty answer is bad output', async (t) => {
  const gh = fakeGh(t, { user: { stdout: 'dung\n' } });
  const host = ghCodeHost({ repo: gh.repo });
  assert.equal(await host.viewer(), 'dung');
  assert.equal(await host.viewer(), 'dung');
  const lookups = gh.calls().filter((c) => c.args[1] === 'user');
  assert.deepEqual(lookups.map((c) => c.args), [['api', 'user', '--jq', '.login']], 'the second call is served from the cache');
});

test('gh: viewer with an empty answer is bad output', async (t) => {
  const gh = fakeGh(t, { user: { stdout: '\n' } });
  await assert.rejects(ghCodeHost({ repo: gh.repo }).viewer(), isServiceError('bad-output'));
});

test('gh: submitReview POSTs one review, the JSON payload goes on stdin, the html_url comes back', async (t) => {
  const gh = fakeGh(t, {
    repo: { stdout: JSON.stringify({ nameWithOwner: 'acme/repo' }) },
    review: { stdout: JSON.stringify({ id: 7, html_url: 'https://github.com/acme/repo/pull/12#pullrequestreview-7' }) },
  });
  const host = ghCodeHost({ repo: gh.repo });
  const review = { event: 'REQUEST_CHANGES' as const, body: 'Two issues.', comments: [{ path: 'src/app.ts', line: 12, body: 'Rename this.' }] };
  assert.deepEqual(await host.submitReview(12, review), { url: 'https://github.com/acme/repo/pull/12#pullrequestreview-7' });
  const call = gh.calls().find((c) => c.args[0] === 'api');
  assert.deepEqual(call?.args, ['api', 'repos/acme/repo/pulls/12/reviews', '--method', 'POST', '--input', '-']);
  assert.deepEqual(JSON.parse(call?.input ?? ''), {
    event: 'REQUEST_CHANGES',
    body: 'Two issues.',
    comments: [{ path: 'src/app.ts', line: 12, side: 'RIGHT', body: 'Rename this.' }],
  });
  await assert.rejects(host.submitReview(12, { ...review, event: 'APPROVE' as 'COMMENT' }), isServiceError('failed'), 'APPROVE is refused before gh runs');
  assert.equal(gh.calls().filter((c) => c.args[0] === 'api').length, 1);
});

test('gh: when gh is unavailable the fallback supplies the branches', async (t) => {
  const gh = fakeGh(t, { auth: { exit: 1, stderr: 'gh: not logged in\n' }, list: { stdout: '[]' } });
  const vcs = { remoteBranches: async () => ['feature/ABC-095-dark-mode', 'main'] } as unknown as Vcs;
  const host = ghCodeHost({ repo: gh.repo, fallback: noneCodeHost(vcs, gh.repo) });
  assert.deepEqual(await host.pullRequests({ head: 'ABC-095' }), [
    { number: 0, title: 'feature/ABC-095-dark-mode', head: 'feature/ABC-095-dark-mode', base: '', url: '', author: '', draft: false },
  ]);
  assert.equal(gh.calls().some((c) => c.args[1] === 'list'), false);
});

test('none: capabilities.pullRequests is false; origin branches stand in as PR-like entries', async () => {
  const vcs = { remoteBranches: async () => ['feature/ABC-095-dark-mode', 'fix/abc-095-x', 'main'] } as unknown as Vcs;
  const host = noneCodeHost(vcs, 'repo');
  assert.equal(host.kind, 'none');
  assert.deepEqual(host.capabilities, { pullRequests: false, review: false });
  assert.deepEqual((await host.pullRequests({ head: 'ABC-095' })).map((p) => p.head), ['feature/ABC-095-dark-mode', 'fix/abc-095-x']);
  const all = await host.pullRequests({});
  assert.equal(all.length, 3);
  assert.equal(all[0]?.number, 0);
  assert.equal(all[0]?.url, '');
  assert.deepEqual(await noneCodeHost(vcs, null).pullRequests({ head: 'ABC-095' }), []);
  assert.deepEqual(await host.available(), { ok: false, reason: 'Chưa cấu hình CODE_HOST=gh' });
  await assert.rejects(host.pullRequestDiff(1), isServiceError('unsupported'));
  await assert.rejects(host.viewer(), isServiceError('unsupported'));
  await assert.rejects(host.pullRequest('https://github.com/acme/repo/pull/1'), isServiceError('unsupported'));
  await assert.rejects(host.pullRequestComments(1), isServiceError('unsupported'));
  await assert.rejects(host.submitReview(1, { event: 'COMMENT', body: '', comments: [] }), isServiceError('unsupported'));
});

test('config: CODE_HOST defaults to none, accepts gh, rejects anything else', () => {
  assert.equal(codeHostKindFromEnv({}), 'none');
  assert.equal(codeHostKindFromEnv({ CODE_HOST: 'gh' }), 'gh');
  assert.equal(codeHostKindFromEnv({ CODE_HOST: 'none' }), 'none');
  assert.throws(() => codeHostKindFromEnv({ CODE_HOST: 'gitlab' }), /CODE_HOST/);
});
