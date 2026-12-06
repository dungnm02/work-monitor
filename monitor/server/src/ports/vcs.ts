// Version control port (git). A single adapter, git-cli (docs/11-external-services.md 4.4).
// The hook path reads .git/HEAD directly instead (deliberate exception: it must be fast).
import type { Version } from '../docs/doc-history.ts';

export interface Vcs {
  currentBranch(dir: string): string | null;
  ensureWorktree(o: { repo: string; base: string; root: string; branch: string }): { dir: string; created: boolean };
  worktrees(repo: string): Map<string, string>; // key -> dir
  diff(dir: string, o: { base: string; exclude: string[] }): Promise<{ patch: string; untracked: string[] }>;
  remoteBranches(repo: string): Promise<string[]>;
  history: {
    // The task's own git repo under .agent-work/KEY.
    ensure(dir: string): void;
    commitAll(dir: string, message: string): string | null;
    log(dir: string, file: string): Version[];
    show(dir: string, rev: string, file: string): string;
    diff(dir: string, from: string, to: string, file: string): string;
  };
}
