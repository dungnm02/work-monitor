import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { authHint, gitCli } from '../src/services/vcs/git-cli.ts';

const VCS = gitCli();
const { history } = VCS;
const { ensure: ensureRepo, commitAll, versions, show, diff, findCommit, headOf, archive } = history;

const tmp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'vcs-history-test-')));
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
const write = (dir: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};

// Three versions of design.md.
function seed() {
  const dir = tmp();
  ensureRepo(dir);
  write(dir, 'design.md', 'v1\n');
  const v1 = commitAll(dir, 'manual edits') as string;
  write(dir, 'design.md', 'v2\n');
  const v2 = commitAll(dir, 'run 1 · design') as string;
  write(dir, 'design.md', 'v3\n');
  const v3 = commitAll(dir, 'run 2 · review(design) · needs-fix') as string;
  return { dir, v1, v2, v3 };
}

test('authHint: a git credential failure gets the gh setup-git hint, other git errors get none', () => {
  assert.match(authHint("git fetch lỗi: fatal: could not read Username for 'https://github.com': terminal prompts disabled"), /gh auth setup-git/);
  assert.match(authHint('git fetch lỗi: remote: Authentication failed for https://github.com/x/y'), /gh auth setup-git/);
  assert.equal(authHint("git fetch lỗi: fatal: couldn't find remote ref feature/x"), '');
});

test('ensureRepo: creates the repo and the local identity, but no .gitignore; a second call returns false', () => {
  const dir = tmp();
  assert.equal(ensureRepo(dir), true);
  assert.ok(fs.existsSync(path.join(dir, '.git')));
  assert.equal(fs.existsSync(path.join(dir, '.gitignore')), false, 'Gemini would skip the files a .gitignore hides');
  assert.equal(git(dir, 'config', 'user.name'), 'work-monitor');
  assert.equal(git(dir, 'config', 'user.email'), 'work-monitor');
  assert.equal(ensureRepo(dir), false);
});

test('ensureRepo: an old board .gitignore is removed, and the next commit records the deletion', () => {
  const dir = tmp();
  ensureRepo(dir);
  write(dir, '.gitignore', 'runs/\ncontext/\ndiff.patch\nchanges/\n.git.broken-*\nsessions.json\nstatus.jsonl\nprogress.jsonl\n');
  git(dir, 'add', '-f', '.gitignore');
  git(dir, 'commit', '-q', '-m', 'old board ignore');
  ensureRepo(dir);
  assert.equal(fs.existsSync(path.join(dir, '.gitignore')), false);
  write(dir, 'a.md', 'a\n');
  commitAll(dir, 'manual edits');
  assert.deepEqual(git(dir, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n'), ['a.md']);
});

test('ensureRepo: an old .gitignore keeps the lines a human added and loses only the board lines', () => {
  const dir = tmp();
  write(dir, '.gitignore', 'node_modules/\nruns/\ndiff.patch\n');
  ensureRepo(dir);
  assert.equal(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), 'node_modules/\n');
});

test('ensureRepo: a .git file pointing to an outer repo is replaced, and the outer repo is untouched', () => {
  const outer = tmp();
  git(outer, 'init', '-q');
  git(outer, 'config', 'user.name', 'outer');
  git(outer, 'config', 'user.email', 'outer@example.invalid');
  write(outer, 'outer.md', 'outer\n');
  git(outer, 'add', '-A');
  git(outer, 'commit', '-q', '-m', 'outer');
  const outerHead = git(outer, 'rev-parse', 'HEAD');
  const dir = path.join(outer, '.agent-work', 'ABC-1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.git'), `gitdir: ${path.join(outer, '.git')}\n`);
  assert.deepEqual(ensureRepo(dir), { recreated: true });
  write(dir, 'design.md', 'v1\n');
  assert.match(String(commitAll(dir, 'manual edits')), /^[0-9a-f]{40}$/);
  assert.equal(git(outer, 'rev-parse', 'HEAD'), outerHead, 'the outer repo got no commit');
  assert.equal(git(outer, 'ls-files'), 'outer.md', 'the outer index is unchanged');
  assert.equal(fs.readdirSync(dir).filter((name) => name.startsWith('.git.broken-')).length, 1);
});

test('ensureRepo: a broken .git is renamed and replaced, and the repo commits again', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, '.git'));
  write(dir, '.git/HEAD', 'not a repo\n');
  assert.deepEqual(ensureRepo(dir), { recreated: true });
  assert.equal(fs.readdirSync(dir).filter((name) => name.startsWith('.git.broken-')).length, 1);
  assert.equal(git(dir, 'config', 'user.name'), 'work-monitor');
  write(dir, 'a.md', 'a\n');
  assert.match(String(commitAll(dir, 'manual edits')), /^[0-9a-f]{40}$/);
  const committed = git(dir, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n');
  assert.ok(!committed.some((f) => f.startsWith('.git.broken-')), 'the repaired .git is ignored');
});

test('ensureRepo: a .git file with garbage is repaired too', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, '.git'), 'not a gitdir pointer\n');
  assert.deepEqual(ensureRepo(dir), { recreated: true });
  assert.equal(git(dir, 'config', 'user.name'), 'work-monitor');
  write(dir, 'a.md', 'a\n');
  commitAll(dir, 'manual edits');
  assert.deepEqual(git(dir, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').sort(), ['a.md'], 'the renamed .git file is ignored');
});

test('ensureRepo: a lock file in a healthy repo is not corruption, so nothing is renamed', () => {
  const dir = tmp();
  ensureRepo(dir);
  fs.writeFileSync(path.join(dir, '.git', 'index.lock'), '');
  assert.equal(ensureRepo(dir), false);
  assert.equal(fs.readdirSync(dir).filter((name) => name.startsWith('.git.broken-')).length, 0);
});

test('commitAll: sha on a change, null when nothing changed, ignored files never count', () => {
  const dir = tmp();
  ensureRepo(dir);
  write(dir, 'a.md', 'a\n');
  const first = commitAll(dir, 'manual edits');
  assert.match(String(first), /^[0-9a-f]{40}$/);
  assert.equal(commitAll(dir, 'manual edits'), null);
  write(dir, 'runs/run.log', 'log\n');
  assert.equal(commitAll(dir, 'only ignored'), null);
  write(dir, 'b.md', 'b\n');
  const second = commitAll(dir, 'run 1 · design');
  assert.match(String(second), /^[0-9a-f]{40}$/);
  assert.notEqual(second, first);
});

test('commitAll: runner bookkeeping (sessions.json, status.jsonl, progress.jsonl) is never committed', () => {
  const dir = tmp();
  ensureRepo(dir);
  write(dir, 'sessions.json', '{}\n');
  write(dir, 'status.jsonl', '{}\n');
  write(dir, 'progress.jsonl', '{"step":1,"of":2,"label":"x"}\n');
  write(dir, 'a.md', 'a\n');
  commitAll(dir, 'run 1 · analyze');
  assert.deepEqual(git(dir, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').sort(), ['a.md']);
});

test('commitAll: review click-state files and output folders at any depth are never committed; a doc still is', () => {
  const dir = tmp();
  ensureRepo(dir);
  for (const file of ['tour-state.json', 'blind.json', 'compare.json', 'verify.json', 'submitted-review.json', 'diff.patch', 'sub/diff.patch', 'changes/a.md.diff', 'context/x.md', 'sub/runs/y.log', '.git.broken-1/HEAD']) {
    write(dir, file, '{}\n');
  }
  assert.equal(commitAll(dir, 'only excluded files'), null, 'a tree with only excluded files makes no commit');
  write(dir, 'design.md', 'v1\n');
  assert.match(String(commitAll(dir, 'manual edits')), /^[0-9a-f]{40}$/);
  assert.deepEqual(git(dir, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n'), ['design.md']);
});

test('commitAll: a repo that tracked review click-state files stops tracking them', () => {
  const dir = tmp();
  ensureRepo(dir);
  write(dir, 'tour-state.json', '{}\n');
  git(dir, 'add', '-f', 'tour-state.json');
  git(dir, 'commit', '-q', '-m', 'old click state');
  write(dir, 'tour-state.json', '{"raised":["h1"]}\n');
  write(dir, 'a.md', 'a\n');
  commitAll(dir, 'run 2 · review');
  assert.deepEqual(git(dir, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n'), ['a.md']);
  assert.ok(fs.existsSync(path.join(dir, 'tour-state.json')), 'the file stays on disk');
});

test('commitAll: a repo that already tracked status.jsonl stops tracking it', () => {
  const dir = tmp();
  ensureRepo(dir);
  write(dir, 'status.jsonl', '{}\n');
  git(dir, 'add', '-f', 'status.jsonl');
  git(dir, 'commit', '-q', '-m', 'old run');
  write(dir, 'status.jsonl', '{}\n{}\n');
  write(dir, 'a.md', 'a\n');
  commitAll(dir, 'run 2 · design');
  assert.ok(!git(dir, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').includes('status.jsonl'));
  assert.ok(fs.existsSync(path.join(dir, 'status.jsonl')), 'the file stays on disk');
});

test('versions: newest first, n counted from the oldest commit touching the file', () => {
  const { dir, v1, v2, v3 } = seed();
  const list = versions(dir, 'design.md');
  assert.deepEqual(list.map((v) => [v.sha, v.n, v.message]), [
    [v3, 3, 'run 2 · review(design) · needs-fix'],
    [v2, 2, 'run 1 · design'],
    [v1, 1, 'manual edits'],
  ]);
  for (const v of list) assert.equal(Number.isNaN(Date.parse(v.at)), false, v.at);
});

test('versions: skip/limit keep n stable, and a file with no history is empty', () => {
  const { dir, v2 } = seed();
  assert.deepEqual(versions(dir, 'design.md', { skip: 1, limit: 1 }).map((v) => [v.sha, v.n]), [[v2, 2]]);
  assert.deepEqual(versions(dir, 'design.md', { skip: 3 }), []);
  assert.deepEqual(versions(dir, 'design.md', { limit: 0 }), []);
  assert.deepEqual(versions(dir, 'nope.md'), []);
});

test('versions, findCommit and headOf on an empty repo do not throw', () => {
  const dir = tmp();
  ensureRepo(dir);
  assert.deepEqual(versions(dir, 'design.md'), []);
  assert.equal(findCommit(dir, 'anything'), null);
  assert.equal(headOf(dir, 'design.md'), null);
  assert.equal(show(dir, 'abcdef0', 'design.md'), null);
});

test('show: raw bytes at a commit, null for an unknown commit or file', () => {
  const { dir, v1 } = seed();
  assert.deepEqual(show(dir, v1, 'design.md'), Buffer.from('v1\n'));
  assert.equal(show(dir, 'deadbee', 'design.md'), null);
  assert.equal(show(dir, v1, 'nope.md'), null);
});

test('diff: unified patch between two versions, empty between the same one', () => {
  const { dir, v1, v3 } = seed();
  const patch = diff(dir, v1, v3, 'design.md');
  assert.match(String(patch), /^diff --git a\/design\.md b\/design\.md$/m);
  assert.match(String(patch), /^-v1$/m);
  assert.match(String(patch), /^\+v3$/m);
  assert.equal(diff(dir, v1, v1, 'design.md'), '');
  assert.equal(diff(dir, v1, '0'.repeat(40), 'design.md'), null, 'a well-formed sha not in this repo is null, not a git error');
});

test('findCommit: newest commit whose message contains the literal text', () => {
  const { dir, v2, v3 } = seed();
  assert.equal(findCommit(dir, 'review(design)'), v3);
  assert.equal(findCommit(dir, 'run 1'), v2);
  assert.equal(findCommit(dir, 'reviewdesign'), null);
  assert.equal(findCommit(dir, ''), null, 'an empty needle must not match the newest commit');
  assert.equal(findCommit(dir), null);
  write(dir, 'design.md', 'v4\n');
  const v4 = commitAll(dir, 'run 3 · review(design) · clean');
  assert.equal(findCommit(dir, 'review(design)'), v4);
  assert.equal(findCommit(dir, 'không có'), null);
});

test('headOf: newest commit touching the file, null when the file has no history', () => {
  const { dir, v3 } = seed();
  assert.equal(headOf(dir, 'design.md'), v3);
  assert.equal(headOf(dir, 'nope.md'), null);
});

test('invalid sha and file are rejected before any git call', () => {
  const { dir, v1 } = seed();
  for (const sha of ['', 'abc', 'ABCDEF0', '../abcdef0', 'a'.repeat(41), 'g'.repeat(40)]) {
    assert.throws(() => show(dir, sha, 'design.md'), /không hợp lệ/);
    assert.throws(() => diff(dir, sha, v1, 'design.md'), /không hợp lệ/);
    assert.throws(() => diff(dir, v1, sha, 'design.md'), /không hợp lệ/);
  }
  for (const file of ['', '../secret.md', 'a/../../b.md', '/abs.md', 'C:\\abs.md', '\\\\server\\share\\a.md', 'a\0b.md']) {
    assert.throws(() => versions(dir, file), /không hợp lệ/);
    assert.throws(() => show(dir, v1, file), /không hợp lệ/);
    assert.throws(() => diff(dir, v1, v1, file), /không hợp lệ/);
    assert.throws(() => headOf(dir, file), /không hợp lệ/);
  }
});

test('file paths are literal pathspecs, not globs', () => {
  const dir = tmp();
  ensureRepo(dir);
  write(dir, 'a[1].md', 'x\n');
  commitAll(dir, 'manual edits');
  assert.equal(versions(dir, 'a[1].md').length, 1);
  assert.deepEqual(versions(dir, '*.md'), []);
  assert.match(String(headOf(dir, 'a[1].md')), /^[0-9a-f]{40}$/);
  assert.equal(headOf(dir, '*.md'), null);
});

test('archive: .git and tracked files move, ignored and untracked files stay behind', () => {
  const { dir, v3 } = seed();
  write(dir, 'notes.md', 'untracked\n');
  write(dir, 'runs/run.log', 'ignored\n');
  fs.unlinkSync(path.join(dir, 'design.md')); // tracked but deleted on disk: the index still has it
  const dest = path.join(tmp(), 'history');
  archive(dir, dest);
  assert.equal(git(dest, 'rev-parse', 'HEAD'), v3);
  // checkout-index applies core.autocrlf on Windows: compare normalized text.
  assert.equal(fs.readFileSync(path.join(dest, 'design.md'), 'utf8').replace(/\r\n/g, '\n'), 'v3\n');
  assert.equal(fs.existsSync(path.join(dest, '.gitignore')), false, 'no board .gitignore to carry over');
  assert.equal(fs.existsSync(path.join(dest, 'notes.md')), false);
  assert.equal(fs.existsSync(path.join(dest, 'runs')), false);
  assert.deepEqual(show(dest, v3, 'design.md'), Buffer.from('v3\n'));
});

test('git never walks up into an outer repo when the task dir has no .git', () => {
  const outer = tmp();
  git(outer, 'init', '-q');
  const dir = path.join(outer, '.agent-work', 'ABC-1');
  write(dir, 'design.md', 'v1\n');
  assert.throws(() => commitAll(dir, 'run 1'));
  assert.equal(headOf(dir, 'design.md'), null);
  assert.throws(() => git(outer, 'rev-parse', 'HEAD')); // the outer repo got no commit
});

// A repo with two commits and a root for review worktrees.
function reviewRepo() {
  const root = tmp();
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');
  write(repo, 'app.js', 'v1\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'v1');
  const v1 = git(repo, 'rev-parse', 'HEAD');
  write(repo, 'app.js', 'v2\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'v2');
  return { root, repo, v1, v2: git(repo, 'rev-parse', 'HEAD') };
}

test('reviewWorktree: detached at the sha, reused and moved on the next round, then removed', () => {
  const { root, repo, v1, v2 } = reviewRepo();
  const wtRoot = path.join(root, 'wt');
  const first = VCS.reviewWorktree(repo, wtRoot, 'ABC-1', v1);
  assert.equal(path.resolve(first.dir), path.resolve(wtRoot, 'review-ABC-1'));
  assert.equal(git(first.dir, 'rev-parse', 'HEAD'), v1);
  assert.equal(git(first.dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD', 'detached, not a branch');
  assert.equal(fs.readFileSync(path.join(first.dir, 'app.js'), 'utf8').replace(/\r\n/g, '\n'), 'v1\n');

  const again = VCS.reviewWorktree(repo, wtRoot, 'ABC-1', v2);
  assert.equal(again.dir, first.dir, 'the existing review worktree is reused');
  assert.equal(git(again.dir, 'rev-parse', 'HEAD'), v2, 'moved to the new head');
  assert.equal(fs.readFileSync(path.join(again.dir, 'app.js'), 'utf8').replace(/\r\n/g, '\n'), 'v2\n');

  VCS.removeWorktree(repo, again.dir);
  assert.equal(fs.existsSync(again.dir), false);
  assert.equal(VCS.worktrees(repo).some((w) => path.resolve(w.dir) === path.resolve(again.dir)), false);
});

test('isAncestor and diffRange: the commits between two PR heads, excludes applied', () => {
  const { root, repo, v1, v2 } = reviewRepo();
  assert.equal(VCS.isAncestor(repo, v1, v2), true);
  assert.equal(VCS.isAncestor(repo, v2, v1), false);
  assert.equal(VCS.isAncestor(repo, v1, '0'.repeat(40)), false, 'an unknown sha is not an ancestor');
  assert.equal(VCS.isAncestor(repo, 'bad', v2), false, 'a malformed sha never reaches git');

  const wt = VCS.reviewWorktree(repo, path.join(root, 'wt'), 'ABC-1', v2).dir;
  const patch = VCS.diffRange(wt, v1, v2, []);
  assert.match(patch, /^diff --git a\/app\.js b\/app\.js$/m);
  assert.match(patch, /^-v1$/m);
  assert.match(patch, /^\+v2$/m);
  assert.equal(VCS.diffRange(wt, v1, v2, [':(exclude,glob)app.js']), '');
  for (const sha of ['', 'abc', 'g'.repeat(40)]) assert.throws(() => VCS.diffRange(wt, sha, v2, []), /không hợp lệ/, sha);
});

test('reviewWorktree: a bad key or sha is refused before any git call; removeWorktree never deletes an unknown dir', () => {
  const { root, repo, v1 } = reviewRepo();
  const wtRoot = path.join(root, 'wt');
  for (const key of ['', '../x', 'ABC-1/../x', 'abc-1']) assert.throws(() => VCS.reviewWorktree(repo, wtRoot, key, v1), /không hợp lệ/, key);
  for (const sha of ['', 'abc', 'not-a-sha', 'v1']) assert.throws(() => VCS.reviewWorktree(repo, wtRoot, 'ABC-1', sha), /không hợp lệ/, sha);
  const other = path.join(root, 'keep');
  fs.mkdirSync(other);
  VCS.removeWorktree(repo, other);
  assert.equal(fs.existsSync(other), true);
});
