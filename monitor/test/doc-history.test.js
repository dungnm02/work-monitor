'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  ensureRepo, commitAll, versions, show, diff, findCommit, headOf, archive,
} = require('../lib/doc-history');

const tmp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'doc-history-test-')));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
const write = (dir, file, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};

// Three versions of design.md: the first commit also brings .gitignore.
function seed() {
  const dir = tmp();
  ensureRepo(dir);
  write(dir, 'design.md', 'v1\n');
  const v1 = commitAll(dir, 'manual edits');
  write(dir, 'design.md', 'v2\n');
  const v2 = commitAll(dir, 'run 1 · design');
  write(dir, 'design.md', 'v3\n');
  const v3 = commitAll(dir, 'run 2 · review(design) · needs-fix');
  return { dir, v1, v2, v3 };
}

test('ensureRepo: creates the repo, the .gitignore and the local identity; a second call returns false', () => {
  const dir = tmp();
  assert.equal(ensureRepo(dir), true);
  assert.ok(fs.existsSync(path.join(dir, '.git')));
  assert.deepEqual(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8').trim().split(/\r?\n/), ['runs/', 'context/', 'diff.patch', 'changes/']);
  assert.equal(git(dir, 'config', 'user.name'), 'work-monitor');
  assert.equal(git(dir, 'config', 'user.email'), 'work-monitor');
  assert.equal(ensureRepo(dir), false);
});

test('ensureRepo: an existing .gitignore keeps its own lines and gets only the missing ones', () => {
  const dir = tmp();
  write(dir, '.gitignore', 'node_modules/\nruns/');
  ensureRepo(dir);
  assert.deepEqual(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8').trim().split(/\r?\n/), ['node_modules/', 'runs/', 'context/', 'diff.patch', 'changes/']);
});

test('ensureRepo: a broken .git is renamed and replaced, and the repo commits again', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, '.git'));
  write(dir, '.git/HEAD', 'not a repo\n');
  assert.deepEqual(ensureRepo(dir), { recreated: true });
  assert.equal(fs.readdirSync(dir).filter((name) => name.startsWith('.git.broken-')).length, 1);
  assert.equal(git(dir, 'config', 'user.name'), 'work-monitor');
  write(dir, 'a.md', 'a\n');
  assert.match(commitAll(dir, 'manual edits'), /^[0-9a-f]{40}$/);
});

test('commitAll: sha on a change, null when nothing changed, ignored files never count', () => {
  const dir = tmp();
  ensureRepo(dir);
  const first = commitAll(dir, 'manual edits');
  assert.match(first, /^[0-9a-f]{40}$/);
  assert.equal(commitAll(dir, 'manual edits'), null);
  write(dir, 'runs/run.log', 'log\n');
  assert.equal(commitAll(dir, 'only ignored'), null);
  write(dir, 'a.md', 'a\n');
  const second = commitAll(dir, 'run 1 · design');
  assert.match(second, /^[0-9a-f]{40}$/);
  assert.notEqual(second, first);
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
  const patch = diff(dir, 'design.md', v1, v3);
  assert.match(patch, /^diff --git a\/design\.md b\/design\.md$/m);
  assert.match(patch, /^-v1$/m);
  assert.match(patch, /^\+v3$/m);
  assert.equal(diff(dir, 'design.md', v1, v1), '');
});

test('findCommit: newest commit whose message contains the literal text', () => {
  const { dir, v2, v3 } = seed();
  assert.equal(findCommit(dir, 'review(design)'), v3);
  assert.equal(findCommit(dir, 'run 1'), v2);
  assert.equal(findCommit(dir, 'reviewdesign'), null);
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
    assert.throws(() => diff(dir, 'design.md', sha, v1), /không hợp lệ/);
    assert.throws(() => diff(dir, 'design.md', v1, sha), /không hợp lệ/);
  }
  for (const file of ['', '../secret.md', 'a/../../b.md', '/abs.md', 'C:\\abs.md', '\\\\server\\share\\a.md', 'a\0b.md']) {
    assert.throws(() => versions(dir, file), /không hợp lệ/);
    assert.throws(() => show(dir, v1, file), /không hợp lệ/);
    assert.throws(() => diff(dir, file, v1, v1), /không hợp lệ/);
    assert.throws(() => headOf(dir, file), /không hợp lệ/);
  }
});

test('archive: .git and tracked files move, ignored and untracked files stay behind', () => {
  const { dir, v3 } = seed();
  write(dir, 'notes.md', 'untracked\n');
  write(dir, 'runs/run.log', 'ignored\n');
  const dest = path.join(tmp(), 'history');
  archive(dir, dest);
  assert.equal(git(dest, 'rev-parse', 'HEAD'), v3);
  assert.equal(fs.readFileSync(path.join(dest, 'design.md'), 'utf8'), 'v3\n');
  assert.equal(fs.readFileSync(path.join(dest, '.gitignore'), 'utf8').includes('runs/'), true);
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
