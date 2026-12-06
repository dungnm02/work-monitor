// Task worktrees: where a run works, the diffs the board shows, and the local files and context copied into it.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { taskKeyFromBranch } from '../../../lib/task-key.js';
import { readIndex } from '../context/task-context.ts';
import { git, gitAsync } from './git.ts';

const FETCH_TIMEOUT_MS = 60000; // shortcut: fixed 60 s; the fetch runs in start() and blocks the board, make it config if a slow remote needs more
// A PR branch typed by the human reaches git as an argument: only plain ref names pass (no leading "-", no "..").
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/;

export function slugify(title: string | null | undefined): string {
  return String(title || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u0110\u0111]/g, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 40).replace(/-+$/, '');
}

export function prBranch(branch: string | null | undefined): string {
  if (typeof branch !== 'string' || !BRANCH_RE.test(branch) || branch.startsWith('-') || branch.includes('..')) {
    throw new Error(`Nhánh PR không hợp lệ: ${branch ?? ''} (chỉ chữ, số và . _ / -, không bắt đầu bằng -, không chứa ..)`);
  }
  return branch;
}

// Peer code review reads the PR as pushed to origin, not the local checkout: fetch it, then diff it against base.
// Two fetches must not interleave: the second would overwrite FETCH_HEAD before the first reads it.
let prChain: Promise<void> = Promise.resolve();
export function prDiff(repo: string, base: string, branch: string, ignore: string[]): Promise<string> {
  const job = prChain.then(async () => {
    try {
      await gitAsync(repo, ['fetch', 'origin', branch], { timeoutMs: FETCH_TIMEOUT_MS });
    } catch (e) {
      throw new Error(`Không fetch được nhánh ${branch} từ origin: ${(e as Error).message}`);
    }
    return gitAsync(repo, ['diff', `${base}...FETCH_HEAD`, '--', ...diffExcludes(ignore)]);
  });
  // Keep the chain alive past a failure but drop the diff text: a fulfilled job would hold it until the next fetch.
  prChain = job.then(() => {}, () => {});
  return job;
}

// Task key -> worktree dir, for every worktree on a task branch (the main repo included). Read only.
export function worktrees(repo: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const block of git(repo, ['worktree', 'list', '--porcelain']).split(/\n\n/)) {
    const dir = /^worktree (.+)$/m.exec(block)?.[1];
    const b = /^branch refs\/heads\/(.+)$/m.exec(block);
    const key = b ? taskKeyFromBranch(b[1]) : null;
    if (dir && key) out.set(key, path.resolve(dir));
  }
  return out;
}

// Where the agent runs for this task: an existing worktree / the main repo if it is on the task branch / a new worktree.
export function ensureWorktree({ repo, base, root, key, title }: { repo: string; base: string; root: string; key: string; title?: string | null }): { dir: string; created: boolean; branch?: string } {
  if (taskKeyFromBranch(git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])) === key) return { dir: repo, created: false };
  const wtPath = worktrees(repo).get(key);
  if (wtPath) return { dir: wtPath, created: false };
  const dir = path.join(root, key);
  // `feature/ABC-1*` also matches ABC-12: keep only this task's own branches.
  const existing = git(repo, ['branch', '--list', `feature/${key}*`, '--format=%(refname:short)']).split('\n').filter((b) => b === `feature/${key}` || b.startsWith(`feature/${key}-`));
  const branch = existing[0] || `feature/${key}${slugify(title) ? '-' + slugify(title) : ''}`;
  fs.mkdirSync(root, { recursive: true });
  if (existing[0]) git(repo, ['worktree', 'add', dir, branch]);
  else git(repo, ['worktree', 'add', '-b', branch, dir, base]);
  return { dir, created: true, branch };
}

// Paths hidden from every diff: the runner's own bookkeeping plus DIFF_IGNORE, as git pathspec excludes.
export function diffExcludes(ignore?: string[] | null): string[] {
  return ['.agent-work', ...(ignore || [])].map((p) => `:(exclude,glob)${p}`);
}

const UNTRACKED_MAX = 200000;
// One untracked file as an all-added diff entry (shared by the sync and async diff: same text).
function untrackedPart(f: string, buf: Buffer): string {
  // Real git headers (hunk / "Binary files") so diff2html on the board parses untracked files like tracked ones.
  const lines = buf.toString('utf8').replace(/\r?\n$/, '').split('\n');
  const body = buf.length > UNTRACKED_MAX || buf.includes(0)
    ? `Binary files /dev/null and b/${f} differ (binary or large file, not shown)`
    : `--- /dev/null\n+++ b/${f}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => '+' + l).join('\n')}`;
  return `diff --git a/${f} b/${f}\nnew file mode 100644 (untracked)\n${body}`;
}
// Worktree changes since it branched off `base` (merge-base, so later commits on base do not show as reverts),
// with a --stat summary first and untracked text files shown as all-added. Read only.
// `ignore` (config.diffIgnore) adds globs hidden from the diff; .agent-work is always hidden.
export function worktreeDiff(dir: string, base: string, ignore?: string[]): string {
  const excl = diffExcludes(ignore);
  const parts = [git(dir, ['diff', '--merge-base', base, '--stat', '--', ...excl]), git(dir, ['diff', '--merge-base', base, '--', ...excl])];
  for (const f of git(dir, ['ls-files', '--others', '--exclude-standard', '--', ...excl]).split('\n').filter(Boolean)) {
    let buf: Buffer;
    try { buf = fs.readFileSync(path.join(dir, f)); } catch { continue; }
    parts.push(untrackedPart(f, buf));
  }
  return parts.filter(Boolean).join('\n\n');
}

// Same output as worktreeDiff; the git calls run in parallel and nothing blocks the event loop.
export async function worktreeDiffAsync(dir: string, base: string, opts: { ignore?: string[]; timeoutMs?: number } = {}): Promise<string> {
  const g = (args: string[]) => gitAsync(dir, args, opts);
  const excl = diffExcludes(opts.ignore);
  const [stat, diff, untracked] = await Promise.all([
    g(['diff', '--merge-base', base, '--stat', '--', ...excl]),
    g(['diff', '--merge-base', base, '--', ...excl]),
    g(['ls-files', '--others', '--exclude-standard', '--', ...excl]),
  ]);
  const files = untracked.split('\n').filter(Boolean);
  const bufs = await Promise.all(files.map((f) => fs.promises.readFile(path.join(dir, f)).catch(() => null)));
  const parts = [stat, diff];
  files.forEach((f, i) => {
    const buf = bufs[i];
    if (buf) parts.push(untrackedPart(f, buf));
  });
  return parts.filter(Boolean).join('\n\n');
}

// Local (untracked / gitignored) rule and skill files of the main repo, copied fresh into a task worktree before each run.
// Tracked files are never overwritten; each copy goes into info/exclude so it cannot be committed by accident.
// Never throws: every problem comes back as a warning string (written to the run log).
export function copyLocalFiles(repo: string, dir: string, list: string[]): string[] {
  if (path.resolve(dir) === path.resolve(repo)) return [];
  const warnings: string[] = [];
  for (const rel of list) {
    try {
      const posix = rel.replace(/\\/g, '/');
      const segs = posix.split('/');
      if (path.isAbsolute(rel) || segs.includes('..') || segs[0] === '.git') {
        warnings.push(`${rel}: must be a path inside the repo, not .git; skipped`);
        continue;
      }
      if (git(repo, ['ls-files', '--', posix])) {
        warnings.push(`${rel}: tracked in git, not copied (commit it on the base branch instead)`);
        continue;
      }
      const src = path.join(repo, rel);
      if (!fs.existsSync(src)) { warnings.push(`${rel}: not found in ${repo}`); continue; }
      const dest = path.join(dir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.cpSync(src, dest, { recursive: true, force: true, dereference: true });
      if (!isIgnored(dir, posix)) addExclude(dir, `/${posix}`);
    } catch (e) {
      warnings.push(`${rel}: ${(e as Error).message}`);
    }
  }
  return warnings;
}

// check-ignore exits 0 when ignored, 1 when not (and on error: treated as not ignored).
function isIgnored(dir: string, posix: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', '--', posix], { cwd: dir, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// info/exclude is shared by all worktrees of the repo, so it lives in the common git dir.
function addExclude(dir: string, line: string): void {
  const file = path.resolve(dir, git(dir, ['rev-parse', '--git-path', 'info/exclude']));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (cur.split(/\r?\n/).includes(line)) return;
  fs.appendFileSync(file, (cur && !cur.endsWith('\n') ? '\n' : '') + line + '\n');
}

// Cached task context (context/task-context.ts) -> <worktree>/.agent-work/<KEY>/context/, replaced on every run.
// Returns { fetchedAt } when the copy is there; { fetchedAt: null, warning } when copying failed. Never throws.
export function copyContext(root: string, key: string, dir: string): { fetchedAt: string | null; warning?: string } {
  const index = root ? readIndex(root, key) : null;
  if (!index) return { fetchedAt: null };
  const dest = path.join(dir, '.agent-work', key, 'context');
  try {
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(path.join(root, key), dest, { recursive: true });
    return { fetchedAt: index.fetchedAt };
  } catch (e) {
    return { fetchedAt: null, warning: (e as Error).message };
  }
}
