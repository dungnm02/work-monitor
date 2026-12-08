// git-cli: the only place that spawns git (docs/11-external-services.md 4.4).
// Two flavours moved here verbatim: the runner's git (worktrees, diffs, remote branches) and the task
// history repo's git (GIT_CEILING_DIRECTORIES, so it never commits into the FE repo around it).
import { execFile, execFileSync, type ExecFileSyncOptions } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { DiffOutput, DiffQuery, Vcs, Version, WorktreeRef } from '../../ports/vcs.ts';

const MAX_BUFFER = 64 * 1024 * 1024;
const ASYNC_TIMEOUT_MS = 30000;
const FETCH_TIMEOUT_MS = 60000; // shortcut: fixed 60 s; the fetch runs in start() and blocks the board, make it config if a slow remote needs more
const REMOTE_TIMEOUT_MS = 15000;
const REMOTE_MAX_BUFFER = 8 * 1024 * 1024;

// ---- runner git: worktrees, diffs, remote branches ----

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_BUFFER }).trim();
}

// Git's credential failures name no fix: point at the one that works for GitHub over HTTPS.
const AUTH_ERROR_RE = /could not read Username|Authentication failed|terminal prompts disabled/i;
const AUTH_HINT = ' — git chưa đăng nhập được GitHub; chạy `gh auth setup-git` rồi thử lại';
export function authHint(msg: string): string {
  return AUTH_ERROR_RE.test(msg) ? AUTH_HINT : '';
}

// Async git for request paths: a hung git rejects after timeoutMs (readable message) instead of blocking the server.
// GIT_TERMINAL_PROMPT=0: a credential prompt would wait on a terminal nobody sees; git fails instead.
function gitAsync(cwd: string, args: string[], { timeoutMs = ASYNC_TIMEOUT_MS }: { timeoutMs?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
    const child = execFile('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER, timeout: timeoutMs, windowsHide: true, env }, (err, stdout) => {
      if (err && err.killed) return reject(new Error(`git ${args[0]} quá ${Math.round(timeoutMs / 1000)} s — dừng`));
      if (err) return reject(new Error(`git ${args[0]} lỗi: ${String((err as { stderr?: string }).stderr || err.message).trim()}`));
      resolve(stdout.trim());
    });
    child.stdin?.end();
  });
}

function currentBranch(dir: string): string | null {
  try {
    return git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']) || null;
  } catch {
    return null;
  }
}

function worktreeRefs(repo: string): WorktreeRef[] {
  const out: WorktreeRef[] = [];
  for (const block of git(repo, ['worktree', 'list', '--porcelain']).split(/\n\n/)) {
    const dir = /^worktree (.+)$/m.exec(block)?.[1];
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
    if (dir && branch) out.push({ dir: path.resolve(dir), branch });
  }
  return out;
}

function branchExists(repo: string, branch: string): boolean {
  return git(repo, ['branch', '--list', branch, '--format=%(refname:short)']).split('\n').includes(branch);
}

// Every worktree path of the repo, detached ones included (a review worktree has no branch).
function worktreePaths(repo: string): string[] {
  return git(repo, ['worktree', 'list', '--porcelain']).split(/\n\n/)
    .map((block) => /^worktree (.+)$/m.exec(block)?.[1] ?? '')
    .filter(Boolean)
    .map((dir) => path.resolve(dir));
}

// Windows paths differ in case between config and git output: compare them case-insensitively there.
const samePath = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const hasWorktreePath = (repo: string, dir: string): boolean => worktreePaths(repo).some((p) => samePath(p, dir));

// A review worktree is created from the task key: no separator, no "..", no absolute path.
const REVIEW_KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;
const COMMIT_RE = /^[0-9a-f]{7,40}$/i;
const REF_RE = /^[A-Za-z0-9._/-]{1,200}$/;

// Detached read-only worktree for a peer code review (docs/13 §5.1c): created once, then moved to the new head.
function reviewWorktree(repo: string, root: string, key: string, sha: string): { dir: string } {
  if (!REVIEW_KEY_RE.test(key)) throw new Error(`Mã task không hợp lệ: ${key}`);
  if (!COMMIT_RE.test(sha)) throw new Error(`sha không hợp lệ: ${sha}`);
  const dir = path.resolve(root, `review-${key}`);
  fs.mkdirSync(root, { recursive: true });
  if (hasWorktreePath(repo, dir)) {
    try {
      git(dir, ['checkout', '--detach', '--force', sha]);
    } catch (e) {
      throw new Error(`Không chuyển worktree review ${dir} sang ${sha}: ${(e as Error).message}`);
    }
    return { dir };
  }
  // A leftover directory git no longer tracks (interrupted add / manual prune) would block `worktree add`.
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  try {
    git(repo, ['worktree', 'add', '--detach', dir, sha]);
  } catch (e) {
    throw new Error(`Không tạo được worktree review ${dir}: ${(e as Error).message}`);
  }
  return { dir };
}

// Removes only a directory git lists as a worktree of this repo: an unknown path is never deleted.
function removeWorktree(repo: string, dir: string): void {
  const target = path.resolve(dir);
  if (!hasWorktreePath(repo, target)) return;
  git(repo, ['worktree', 'remove', '--force', target]);
}

// Re-review between two PR heads (docs/13 §5.1a). A sha git no longer has (force-push) is simply not an ancestor.
function isAncestor(dir: string, old: string, head: string): boolean {
  if (!COMMIT_RE.test(old) || !COMMIT_RE.test(head)) return false;
  try {
    git(dir, ['merge-base', '--is-ancestor', old, head]);
    return true;
  } catch {
    return false;
  }
}

function diffRange(dir: string, from: string, to: string, exclude: string[]): string {
  if (!COMMIT_RE.test(from) || !COMMIT_RE.test(to)) throw new Error(`sha không hợp lệ: ${from}..${to}`);
  return git(dir, ['diff', `${from}..${to}`, '--', ...exclude]);
}

// Peer code review reads the PR as pushed to origin, not the local checkout: fetch it, then diff it against base.
// Two fetches must not interleave: the second would overwrite FETCH_HEAD before the first reads it.
let prChain: Promise<void> = Promise.resolve();

function diffSync(dir: string, { base, exclude }: DiffQuery): DiffOutput {
  return {
    stat: git(dir, ['diff', '--merge-base', base, '--stat', '--', ...exclude]),
    patch: git(dir, ['diff', '--merge-base', base, '--', ...exclude]),
    untracked: git(dir, ['ls-files', '--others', '--exclude-standard', '--', ...exclude]).split('\n').filter(Boolean),
  };
}

async function diffAsync(dir: string, { base, exclude, timeoutMs }: DiffQuery & { timeoutMs?: number }): Promise<DiffOutput> {
  const g = (args: string[]) => gitAsync(dir, args, { timeoutMs });
  const [stat, patch, untracked] = await Promise.all([
    g(['diff', '--merge-base', base, '--stat', '--', ...exclude]),
    g(['diff', '--merge-base', base, '--', ...exclude]),
    g(['ls-files', '--others', '--exclude-standard', '--', ...exclude]),
  ]);
  return { stat, patch, untracked: untracked.split('\n').filter(Boolean) };
}

// ---- task history repo: .agent-work/KEY/.git ----

const SHA_RE = /^[0-9a-f]{7,40}$/;
// .git.broken-*: a repaired .git is renamed inside the task dir; never commit its old object store.
// sessions.json holds harness session ids; status.jsonl / progress.jsonl are runner bookkeeping: neither is a version.
const HISTORY_IGNORE = ['runs/', 'context/', 'diff.patch', 'changes/', '.git.broken-*', 'sessions.json', 'status.jsonl', 'progress.jsonl'];
// Review click-state files: they change on every click and are not versions. Same names as board/review-comments.ts
// and board/tour.ts; this adapter may not import the board (architecture test).
const REVIEW_STATE_FILES = ['tour-state.json', 'blind.json', 'compare.json', 'verify.json', 'submitted-review.json'];
const HISTORY_EXCLUDED = [...HISTORY_IGNORE, ...REVIEW_STATE_FILES];
// Excluded by pathspec, not by a .gitignore: Gemini's file tools obey .gitignore and would skip the files agents must read.
// Each name is excluded at any depth, and a directory with everything under it.
const HISTORY_EXCLUDE_PATHSPECS = HISTORY_EXCLUDED.flatMap((entry) => {
  const name = entry.replace(/\/$/, '');
  return [`:(exclude,glob)**/${name}`, `:(exclude,glob)**/${name}/**`];
});

// The task dir sits inside the FE repo's worktree: never let git walk up and commit there instead.
const docGit = (dir: string, args: string[], opts: ExecFileSyncOptions = {}): string | Buffer => execFileSync('git', args, {
  cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_BUFFER,
  env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(path.resolve(dir)) }, ...opts,
});
const docText = (dir: string, args: string[]): string => String(docGit(dir, args, { encoding: 'utf8' }));

// Inputs that reach git as a revision or a pathspec: a bad value must fail before any git call.
function assertSha(sha: unknown): asserts sha is string {
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) throw new Error(`sha không hợp lệ: ${sha}`);
}
function assertFile(file: unknown): void {
  const s = typeof file === 'string' ? file : '';
  const parts = s.split(/[\\/]/);
  if (!s || s.includes('\0') || /^[\\/]/.test(s) || /^[A-Za-z]:/.test(s) || parts.includes('..')) {
    throw new Error(`Đường dẫn file không hợp lệ: ${file}`);
  }
}

// A .git this task owns is a real directory whose own git dir is that directory. A .git file or link
// resolves to another repo (possibly the FE repo's), so it is replaced and that repo is never touched.
// Lock / ownership errors are not corruption: they throw and keep the history.
function corrupt(dir: string, stat: fs.Stats): boolean {
  if (!stat.isDirectory()) return true;
  try {
    const gitDir = docText(dir, ['--git-dir', '.git', 'rev-parse', '--absolute-git-dir']).trim();
    return fs.realpathSync.native(gitDir) !== fs.realpathSync.native(path.join(dir, '.git'));
  } catch (e) {
    const { stderr, message } = (e ?? {}) as { stderr?: unknown; message?: unknown };
    const text = String(stderr || message || '');
    if (/not a git repository|invalid gitfile format/i.test(text)) return true;
    throw e;
  }
}

// Repos made while the board wrote a .gitignore here still have it: Gemini then skips the version files. Drop the
// board's lines; a file that held only those is removed, and the next commitAll records the deletion.
function dropOldIgnore(dir: string): void {
  const file = path.join(dir, '.gitignore');
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return; // no file: nothing to migrate
  }
  const lines = text.split(/\r?\n/);
  const kept = lines.filter((line) => !HISTORY_IGNORE.includes(line));
  if (kept.length === lines.length) return;
  if (kept.every((line) => !line.trim())) fs.rmSync(file);
  else fs.writeFileSync(file, kept.join('\n'));
}

// lstat, not existsSync: a dangling link named .git still has to be replaced.
function lstatOrNull(file: string): fs.Stats | null {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

function ensureRepo(dir: string): boolean | { recreated: true } {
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
  if (created) docText(dir, ['init', '-q']);
  dropOldIgnore(dir);
  docText(dir, ['config', 'user.name', 'work-monitor']);
  docText(dir, ['config', 'user.email', 'work-monitor']);
  return recreated ? { recreated: true } : created;
}

// Commits every change; null when the tree was already clean (no empty commits).
function commitAll(dir: string, message: string): string | null {
  if (!docText(dir, ['status', '--porcelain', '--', '.', ...HISTORY_EXCLUDE_PATHSPECS]).trim()) return null;
  // Repos made before these files were excluded still track them: drop them from the index once.
  docText(dir, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...HISTORY_EXCLUDED]);
  docText(dir, ['add', '-A', '--', '.', ...HISTORY_EXCLUDE_PATHSPECS]);
  docText(dir, ['commit', '-q', '-m', message]);
  return docText(dir, ['rev-parse', 'HEAD']).trim();
}

// True when the sha names a commit in this repo (a well-formed sha can still be unknown).
function hasCommit(dir: string, sha: string): boolean {
  try {
    docGit(dir, ['cat-file', '-e', `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

// Versions of a file, newest first. n is 1-based from the oldest commit that touched the file,
// so n stays stable when older versions are paginated away.
// One git call for the list and the total: a commit landing between two calls would skew n.
function versions(dir: string, file: string, { skip = 0, limit = 20 }: { skip?: number; limit?: number } = {}): Version[] {
  assertFile(file);
  const start = Math.max(0, Math.trunc(skip) || 0);
  const count = Math.max(0, Math.trunc(limit) || 0);
  let log: string;
  try {
    log = docText(dir, ['log', '--format=%H%x00%cI%x00%s', '--', `:(literal)${file}`]);
  } catch {
    return []; // no commits yet
  }
  const all = log.split('\n').filter(Boolean);
  const total = all.length;
  if (!count || start >= total) return [];
  return all.slice(start, start + count).map((line, i) => {
    const [sha = '', at = '', message = ''] = line.split('\0');
    return { sha, n: total - start - i, at, message };
  });
}

// Raw bytes of a file at one commit; null when the commit or file does not exist.
function show(dir: string, rev: string, file: string): Buffer | null {
  assertSha(rev);
  assertFile(file);
  try {
    return docGit(dir, ['show', `${rev}:${file}`]) as Buffer;
  } catch {
    return null;
  }
}

// Unified patch of one file between two commits; null when either commit is not in this repo.
function diff(dir: string, from: string, to: string, file: string): string | null {
  assertSha(from);
  assertSha(to);
  assertFile(file);
  if (!hasCommit(dir, from) || !hasCommit(dir, to)) return null;
  return docText(dir, ['diff', from, to, '--', `:(literal)${file}`]);
}

// Newest commit whose subject contains the text (literal, not a regex); null when none.
function findCommit(dir: string, grep?: string | null): string | null {
  const needle = String(grep ?? '');
  if (!needle) return null; // '' would match every commit
  let log: string;
  try {
    log = docText(dir, ['log', '--format=%H%x00%s']);
  } catch {
    return null;
  }
  for (const line of log.split('\n')) {
    const [sha = '', message = ''] = line.split('\0');
    if (sha && message.includes(needle)) return sha;
  }
  return null;
}

// Newest commit that touched the file; null when the file has no history.
function headOf(dir: string, file: string): string | null {
  assertFile(file);
  try {
    return docText(dir, ['log', '-n', '1', '--format=%H', '--', `:(literal)${file}`]).trim() || null;
  } catch {
    return null;
  }
}

// HEAD sha; null when the repo has no commit yet (git rev-parse -q exits 1). Other errors throw.
function head(dir: string): string | null {
  try {
    return docText(dir, ['rev-parse', '--verify', '-q', 'HEAD']).trim() || null;
  } catch (e) {
    if ((e as { status?: number }).status === 1) return null;
    throw e;
  }
}

function subjects(dir: string): string[] {
  return docText(dir, ['log', '--format=%s']).split('\n');
}

// Moves the history with the worktree: .git plus every tracked file, no ignored or untracked files.
function archive(dir: string, dest: string): void {
  const gitDir = path.join(dir, '.git');
  if (!fs.existsSync(gitDir)) throw new Error(`Không phải repo git: ${dir}`);
  const target = path.resolve(dest);
  fs.mkdirSync(target, { recursive: true });
  fs.cpSync(gitDir, path.join(target, '.git'), { recursive: true });
  // From the index, so a tracked file deleted from disk does not abort the archive; prefix must be absolute with a trailing slash.
  docText(dir, ['checkout-index', '-a', '-f', `--prefix=${target.replace(/\\/g, '/')}/`]);
}

export function gitCli(): Vcs {
  return {
    currentBranch,
    branches(repo, pattern) {
      return git(repo, ['branch', '--list', pattern, '--format=%(refname:short)']).split('\n').filter(Boolean);
    },
    worktrees: worktreeRefs,
    ensureWorktree({ repo, base, root, key, branch }) {
      if (currentBranch(repo) === branch) return { dir: repo, created: false };
      const found = worktreeRefs(repo).find((w) => w.branch === branch);
      if (found) return { dir: found.dir, created: false };
      const dir = path.join(root, key);
      fs.mkdirSync(root, { recursive: true });
      if (branchExists(repo, branch)) git(repo, ['worktree', 'add', dir, branch]);
      else git(repo, ['worktree', 'add', '-b', branch, dir, base]);
      return { dir, created: true };
    },
    diff: diffSync,
    diffAsync,
    branchDiff(repo, base, branch, exclude) {
      const job = prChain.then(async () => {
        try {
          await gitAsync(repo, ['fetch', 'origin', branch], { timeoutMs: FETCH_TIMEOUT_MS });
        } catch (e) {
          const message = (e as Error).message;
          throw new Error(`Không fetch được nhánh ${branch} từ origin: ${message}${authHint(message)}`);
        }
        return gitAsync(repo, ['diff', `${base}...FETCH_HEAD`, '--', ...exclude]);
      });
      // Keep the chain alive past a failure but drop the diff text: a fulfilled job would hold it until the next fetch.
      prChain = job.then(() => {}, () => {});
      return job;
    },
    async fetchRef(repo, ref) {
      const name = String(ref ?? '');
      if (!REF_RE.test(name) || name.startsWith('-') || name.includes('..')) throw new Error(`Ref không hợp lệ: ${name}`);
      const job = prChain.then(async () => {
        try {
          await gitAsync(repo, ['fetch', 'origin', name], { timeoutMs: FETCH_TIMEOUT_MS });
        } catch (e) {
          const message = (e as Error).message;
          throw new Error(`Không fetch được ${name} từ origin: ${message}${authHint(message)}`);
        }
      });
      prChain = job.then(() => {}, () => {});
      await job;
    },
    reviewWorktree,
    removeWorktree,
    isAncestor,
    diffRange,
    remoteBranches(repo, { timeoutMs = REMOTE_TIMEOUT_MS } = {}) {
      return new Promise((resolve, reject) => {
        execFile('git', ['ls-remote', '--heads', 'origin'], { cwd: repo, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: REMOTE_MAX_BUFFER }, (err, stdout, stderr) => {
          if (err && err.killed) return reject(new Error(`git ls-remote quá ${Math.round(timeoutMs / 1000)} s — dừng`));
          if (err) return reject(new Error(`git ls-remote lỗi: ${String(stderr || err.message).trim()}`));
          const branches = String(stdout || '')
            .split('\n')
            .map((line) => /^[0-9a-f]+\trefs\/heads\/(.+)$/.exec(line.trim()))
            .filter((m): m is RegExpExecArray => m !== null)
            .map((m) => m[1] ?? '');
          resolve(branches);
        });
      });
    },
    isTracked: (dir, file) => git(dir, ['ls-files', '--', file]) !== '',
    isIgnored(dir, file) {
      // check-ignore exits 0 when ignored, 1 when not (and on error: treated as not ignored).
      try {
        execFileSync('git', ['check-ignore', '-q', '--', file], { cwd: dir, stdio: 'ignore' });
        return true;
      } catch {
        return false;
      }
    },
    // info/exclude is shared by all worktrees of the repo, so it lives in the common git dir.
    excludeFile: (dir) => path.resolve(dir, git(dir, ['rev-parse', '--git-path', 'info/exclude'])),
    history: { ensure: ensureRepo, commitAll, head, subjects, versions, show, diff, findCommit, headOf, archive },
  };
}
