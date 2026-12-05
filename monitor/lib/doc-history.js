// History of one task's hand-off docs: a small git repo under .agent-work/<KEY>/.
// Every agent run is a version; a version of a file is a commit that touched it.
// Design: docs/09-context-and-versioning.md §2.5.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SHA_RE = /^[0-9a-f]{7,40}$/;
// .git.broken-*/: a repaired .git is renamed inside the task dir; never commit its old object store.
const IGNORE = ['runs/', 'context/', 'diff.patch', 'changes/', '.git.broken-*/'];

// The task dir sits inside the FE repo's worktree: never let git walk up and commit there instead.
const git = (dir, args, opts = {}) => execFileSync('git', args, {
  cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
  env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(path.resolve(dir)) }, ...opts,
});
const gitText = (dir, args) => git(dir, args, { encoding: 'utf8' });

// Inputs that reach git as a revision or a pathspec: a bad value must fail before any git call.
function assertSha(sha) {
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) throw new Error(`sha không hợp lệ: ${sha}`);
}
function assertFile(file) {
  const s = typeof file === 'string' ? file : '';
  const parts = s.split(/[\\/]/);
  if (!s || s.includes('\0') || /^[\\/]/.test(s) || /^[A-Za-z]:/.test(s) || parts.includes('..')) {
    throw new Error(`Đường dẫn file không hợp lệ: ${file}`);
  }
}

// An existing .git can still be broken (half-deleted, garbage file): only a .git git cannot even
// resolve is replaced. Lock / ownership errors are not corruption: they throw and keep the history.
function corrupt(dir) {
  try {
    git(dir, ['--git-dir', '.git', 'rev-parse', '--git-dir']);
    return false;
  } catch (e) {
    const text = String((e && (e.stderr || e.message)) || '');
    if (/not a git repository|invalid gitfile format/i.test(text)) return true;
    throw e;
  }
}

// The task repo's .gitignore: keep lines a human added, add the runner's own folders.
function ensureIgnore(dir) {
  const file = path.join(dir, '.gitignore');
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch { /* first run: no file yet */ }
  const lines = text.split(/\r?\n/);
  const missing = IGNORE.filter((line) => !lines.includes(line));
  if (!missing.length) return;
  fs.writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
}

// Creates the repo when missing; a broken .git is renamed and a fresh repo takes its place.
// Returns true when created, false when it was already usable, { recreated: true } after a repair.
function ensureRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const gitDir = path.join(dir, '.git');
  let created = false;
  let recreated = false;
  if (!fs.existsSync(gitDir)) {
    created = true;
  } else if (corrupt(dir)) {
    fs.renameSync(gitDir, `${gitDir}.broken-${Date.now()}`);
    created = true;
    recreated = true;
  }
  if (created) gitText(dir, ['init', '-q']);
  ensureIgnore(dir);
  gitText(dir, ['config', 'user.name', 'work-monitor']);
  gitText(dir, ['config', 'user.email', 'work-monitor']);
  return recreated ? { recreated: true } : created;
}

// Commits every change; null when the tree was already clean (no empty commits).
function commitAll(dir, message) {
  if (!gitText(dir, ['status', '--porcelain']).trim()) return null;
  gitText(dir, ['add', '-A']);
  gitText(dir, ['commit', '-q', '-m', String(message)]);
  return gitText(dir, ['rev-parse', 'HEAD']).trim();
}

// Versions of a file, newest first. n is 1-based from the oldest commit that touched the file,
// so n stays stable when older versions are paginated away.
function versions(dir, file, { skip = 0, limit = 20 } = {}) {
  assertFile(file);
  const spec = `:(literal)${file}`;
  const start = Math.max(0, Math.trunc(skip) || 0);
  const count = Math.max(0, Math.trunc(limit) || 0);
  let total;
  try {
    total = Number(gitText(dir, ['rev-list', '--count', 'HEAD', '--', spec]).trim()) || 0;
  } catch {
    return []; // no commits yet
  }
  if (!total || !count || start >= total) return [];
  const log = gitText(dir, ['log', `--skip=${start}`, '-n', String(count), '--format=%H%x00%cI%x00%s', '--', spec]);
  return log.split('\n').filter(Boolean).map((line, i) => {
    const [sha, at, message] = line.split('\0');
    return { sha, n: total - start - i, at, message };
  });
}

// Raw bytes of a file at one commit; null when the commit or file does not exist.
function show(dir, sha, file) {
  assertSha(sha);
  assertFile(file);
  try {
    return git(dir, ['show', `${sha}:${file}`]);
  } catch {
    return null;
  }
}

// Unified patch of one file between two commits.
function diff(dir, file, from, to) {
  assertSha(from);
  assertSha(to);
  assertFile(file);
  return gitText(dir, ['diff', from, to, '--', `:(literal)${file}`]);
}

// Newest commit whose subject contains the text (literal, not a regex); null when none.
function findCommit(dir, grep) {
  const needle = String(grep ?? '');
  if (!needle) return null; // '' would match every commit
  let log;
  try {
    log = gitText(dir, ['log', '--format=%H%x00%s']);
  } catch {
    return null;
  }
  for (const line of log.split('\n')) {
    const [sha, message] = line.split('\0');
    if (sha && (message || '').includes(needle)) return sha;
  }
  return null;
}

// Newest commit that touched the file; null when the file has no history.
function headOf(dir, file) {
  assertFile(file);
  try {
    return gitText(dir, ['log', '-n', '1', '--format=%H', '--', `:(literal)${file}`]).trim() || null;
  } catch {
    return null;
  }
}

// Moves the history with the worktree: .git plus every tracked file, no ignored or untracked files.
function archive(dir, dest) {
  const gitDir = path.join(dir, '.git');
  if (!fs.existsSync(gitDir)) throw new Error(`Không phải repo git: ${dir}`);
  const target = path.resolve(dest);
  fs.mkdirSync(target, { recursive: true });
  fs.cpSync(gitDir, path.join(target, '.git'), { recursive: true });
  // From the index, so a tracked file deleted from disk does not abort the archive; prefix must be absolute with a trailing slash.
  gitText(dir, ['checkout-index', '-a', '-f', `--prefix=${target.replace(/\\/g, '/')}/`]);
}

module.exports = { ensureRepo, commitAll, versions, show, diff, findCommit, headOf, archive };
