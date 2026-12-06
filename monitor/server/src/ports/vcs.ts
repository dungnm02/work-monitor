// Version control port (git). A single adapter, git-cli (docs/11-external-services.md 4.4).
// The hook path reads .git/HEAD directly instead (deliberate exception: it must be fast).
export interface Version {
  sha: string;
  n: number;
  at: string;
  message: string;
}

export interface DiffQuery {
  base: string;
  exclude: string[]; // git pathspec excludes, built by diffExcludes() in the core
}

export interface DiffOutput {
  stat: string; // `diff --stat` against the merge-base
  patch: string; // full patch against the merge-base
  untracked: string[]; // untracked files, excludes applied
}

export interface WorktreeRef {
  dir: string;
  branch: string;
}

// The task's own git repo under .agent-work/KEY (docs/09 §2.5): one commit per agent run.
export interface VcsHistory {
  // Creates the repo when missing; repairs a broken .git by renaming it.
  ensure(dir: string): boolean | { recreated: true };
  commitAll(dir: string, message: string): string | null; // null when the tree was already clean
  head(dir: string): string | null; // null when the repo has no commit yet
  subjects(dir: string): string[]; // commit subjects, newest first
  versions(dir: string, file: string, page?: { skip?: number; limit?: number }): Version[];
  show(dir: string, rev: string, file: string): Buffer | null;
  diff(dir: string, from: string, to: string, file: string): string | null;
  findCommit(dir: string, grep?: string | null): string | null;
  headOf(dir: string, file: string): string | null;
  archive(dir: string, dest: string): void;
}

export interface Vcs {
  currentBranch(dir: string): string | null;
  branches(repo: string, pattern: string): string[];
  worktrees(repo: string): WorktreeRef[];
  // Where a run works for one task: the repo itself on the branch, an existing worktree, or a new one at root/key.
  ensureWorktree(o: { repo: string; base: string; root: string; key: string; branch: string }): { dir: string; created: boolean };
  diff(dir: string, o: DiffQuery): DiffOutput;
  diffAsync(dir: string, o: DiffQuery & { timeoutMs?: number }): Promise<DiffOutput>;
  // Peer review: fetch the branch from origin first, then diff it against base.
  branchDiff(repo: string, base: string, branch: string, exclude: string[]): Promise<string>;
  // Peer review from a PR: fetch the ref (branch or sha) so its commits are local, then check them out.
  fetchRef(repo: string, ref: string): Promise<void>;
  // Read-only detached worktree at <root>/review-<KEY>, moved to the new sha when it already exists.
  reviewWorktree(repo: string, root: string, key: string, sha: string): { dir: string };
  removeWorktree(repo: string, dir: string): void;
  // Re-review (docs/13 §5.1a): whether old is an ancestor of head; false for a force-push or an unknown sha.
  isAncestor(dir: string, old: string, head: string): boolean;
  // Patch between two commits of a review worktree, excludes applied.
  diffRange(dir: string, from: string, to: string, exclude: string[]): string;
  remoteBranches(repo: string, opts?: { timeoutMs?: number }): Promise<string[]>;
  // copyLocalFiles() guards: the core copies files, these three only ask git about them.
  isTracked(dir: string, file: string): boolean;
  isIgnored(dir: string, file: string): boolean;
  excludeFile(dir: string): string; // absolute path of info/exclude, shared by all worktrees of the repo
  history: VcsHistory;
}
