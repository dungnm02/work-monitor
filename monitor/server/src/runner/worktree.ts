// Task worktrees: where a run works, the diffs the board shows, and the local files and context copied into it.
// Every git call goes through the injected Vcs (services/vcs/git-cli.ts); the pure helpers stay here.
import fs from 'node:fs';
import path from 'node:path';
import { taskKeyFromBranch } from '../../../lib/task-key.js';
import { readIndex } from '../context/task-context.ts';
import type { DiffOutput, Vcs } from '../ports/vcs.ts';

export function slugify(title: string | null | undefined): string {
  return String(title || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u0110\u0111]/g, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 40).replace(/-+$/, '');
}

// A PR branch typed by the human reaches git as an argument: only plain ref names pass (no leading "-", no "..").
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/;
export function prBranch(branch: string | null | undefined): string {
  if (typeof branch !== 'string' || !BRANCH_RE.test(branch) || branch.startsWith('-') || branch.includes('..')) {
    throw new Error(`Nhánh PR không hợp lệ: ${branch ?? ''} (chỉ chữ, số và . _ / -, không bắt đầu bằng -, không chứa ..)`);
  }
  return branch;
}

// Task key -> worktree dir, for every worktree on a task branch (the main repo included). Read only.
export function worktrees(vcs: Vcs, repo: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const { dir, branch } of vcs.worktrees(repo)) {
    const key = taskKeyFromBranch(branch);
    if (key) out.set(key, dir);
  }
  return out;
}

// Where the agent runs for this task: an existing worktree / the main repo if it is on the task branch / a new worktree.
export function ensureWorktree(vcs: Vcs, { repo, base, root, key, title }: { repo: string; base: string; root: string; key: string; title?: string | null }): { dir: string; created: boolean; branch?: string } {
  if (taskKeyFromBranch(vcs.currentBranch(repo)) === key) return { dir: repo, created: false };
  const wtPath = worktrees(vcs, repo).get(key);
  if (wtPath) return { dir: wtPath, created: false };
  // `feature/ABC-1*` also matches ABC-12: keep only this task's own branches.
  const existing = vcs.branches(repo, `feature/${key}*`).filter((b) => b === `feature/${key}` || b.startsWith(`feature/${key}-`));
  const branch = existing[0] || `feature/${key}${slugify(title) ? '-' + slugify(title) : ''}`;
  return { ...vcs.ensureWorktree({ repo, base, root, key, branch }), branch };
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
export function worktreeDiff(vcs: Vcs, dir: string, base: string, ignore?: string[]): string {
  const diff = vcs.diff(dir, { base, exclude: diffExcludes(ignore) });
  const parts = [diff.stat, diff.patch];
  for (const f of diff.untracked) {
    let buf: Buffer;
    try { buf = fs.readFileSync(path.join(dir, f)); } catch { continue; }
    parts.push(untrackedPart(f, buf));
  }
  return parts.filter(Boolean).join('\n\n');
}

// Same output as worktreeDiff; the git calls run in parallel and nothing blocks the event loop.
export async function worktreeDiffAsync(vcs: Vcs, dir: string, base: string, opts: { ignore?: string[]; timeoutMs?: number } = {}): Promise<string> {
  const diff: DiffOutput = await vcs.diffAsync(dir, { base, exclude: diffExcludes(opts.ignore), timeoutMs: opts.timeoutMs });
  const bufs = await Promise.all(diff.untracked.map((f) => fs.promises.readFile(path.join(dir, f)).catch(() => null)));
  const parts = [diff.stat, diff.patch];
  diff.untracked.forEach((f, i) => {
    const buf = bufs[i];
    if (buf) parts.push(untrackedPart(f, buf));
  });
  return parts.filter(Boolean).join('\n\n');
}

// Local (untracked / gitignored) rule and skill files of the main repo, copied fresh into a task worktree before each run.
// Tracked files are never overwritten; each copy goes into info/exclude so it cannot be committed by accident.
// Never throws: every problem comes back as a warning string (written to the run log).
export function copyLocalFiles(vcs: Vcs, repo: string, dir: string, list: string[]): string[] {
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
      if (vcs.isTracked(repo, posix)) {
        warnings.push(`${rel}: tracked in git, not copied (commit it on the base branch instead)`);
        continue;
      }
      const src = path.join(repo, rel);
      if (!fs.existsSync(src)) { warnings.push(`${rel}: not found in ${repo}`); continue; }
      const dest = path.join(dir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.cpSync(src, dest, { recursive: true, force: true, dereference: true });
      if (!vcs.isIgnored(dir, posix)) addExclude(vcs.excludeFile(dir), `/${posix}`);
    } catch (e) {
      warnings.push(`${rel}: ${(e as Error).message}`);
    }
  }
  return warnings;
}

function addExclude(file: string, line: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (cur.split(/\r?\n/).includes(line)) return;
  fs.appendFileSync(file, (cur && !cur.endsWith('\n') ? '\n' : '') + line + '\n');
}

// Cached task context (context/task-context.ts) -> <worktree>/.agent-work/<KEY>/context/, replaced on every run.
// Returns { fetchedAt, implementKey? } from the index it read when the copy is there; { fetchedAt: null, warning }
// when copying failed. Never throws.
export function copyContext(root: string, key: string, dir: string): { fetchedAt: string | null; implementKey?: string; warning?: string } {
  const index = root ? readIndex(root, key) : null;
  if (!index) return { fetchedAt: null };
  const dest = path.join(dir, '.agent-work', key, 'context');
  try {
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(path.join(root, key), dest, { recursive: true });
    return { fetchedAt: index.fetchedAt, ...(index.implementKey ? { implementKey: index.implementKey } : {}) };
  } catch (e) {
    return { fetchedAt: null, warning: (e as Error).message };
  }
}
