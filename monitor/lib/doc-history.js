// History of one task's hand-off docs: a small git repo under .agent-work/<KEY>/.
// Every agent run is a version; a version of a file is a commit that touched it.
// Design: docs/09-context-and-versioning.md §2.5.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SHA_RE = /^[0-9a-f]{7,40}$/;
// .git.broken-*: a repaired .git is renamed inside the task dir; never commit its old object store.
// sessions.json holds harness session ids; status.jsonl is runner bookkeeping: neither is a version.
const IGNORE = ['runs/', 'context/', 'diff.patch', 'changes/', '.git.broken-*', 'sessions.json', 'status.jsonl'];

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

// A .git this task owns is a real directory whose own git dir is that directory. A .git file or link
// resolves to another repo (possibly the FE repo's), so it is replaced and that repo is never touched.
// Lock / ownership errors are not corruption: they throw and keep the history.
function corrupt(dir, stat) {
  if (!stat.isDirectory()) return true;
  try {
    const gitDir = gitText(dir, ['--git-dir', '.git', 'rev-parse', '--absolute-git-dir']).trim();
    return fs.realpathSync.native(gitDir) !== fs.realpathSync.native(path.join(dir, '.git'));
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

// lstat, not existsSync: a dangling link named .git still has to be replaced.
function lstatOrNull(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

// Creates the repo when missing; a broken .git is renamed and a fresh repo takes its place.
// Returns true when created, false when it was already usable, { recreated: true } after a repair.
function ensureRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const gitDir = path.join(dir, '.git');
  const stat = lstatOrNull(gitDir);
  let created = false;
  let recreated = false;
  if (!stat) {
    created = true;
  } else if (corrupt(dir, stat)) {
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
  // Repos made before these files were ignored still track them: drop them from the index once.
  gitText(dir, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', 'sessions.json', 'status.jsonl']);
  gitText(dir, ['add', '-A']);
  gitText(dir, ['commit', '-q', '-m', String(message)]);
  return gitText(dir, ['rev-parse', 'HEAD']).trim();
}

// Versions of a file, newest first. n is 1-based from the oldest commit that touched the file,
// so n stays stable when older versions are paginated away.
// One git call for the list and the total: a commit landing between two calls would skew n.
function versions(dir, file, { skip = 0, limit = 20 } = {}) {
  assertFile(file);
  const start = Math.max(0, Math.trunc(skip) || 0);
  const count = Math.max(0, Math.trunc(limit) || 0);
  let log;
  try {
    log = gitText(dir, ['log', '--format=%H%x00%cI%x00%s', '--', `:(literal)${file}`]);
  } catch {
    return []; // no commits yet
  }
  const all = log.split('\n').filter(Boolean);
  const total = all.length;
  if (!count || start >= total) return [];
  return all.slice(start, start + count).map((line, i) => {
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

// True when the sha names a commit in this repo (a well-formed sha can still be unknown).
function hasCommit(dir, sha) {
  try {
    git(dir, ['cat-file', '-e', `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

// Unified patch of one file between two commits; null when either commit is not in this repo.
function diff(dir, file, from, to) {
  assertSha(from);
  assertSha(to);
  assertFile(file);
  if (!hasCommit(dir, from) || !hasCommit(dir, to)) return null;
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
