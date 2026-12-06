// PR branch suggestions for a code review card: which branches on origin name the task the card reviews.
// Plain Node, no dependencies.
import type { Vcs } from '../ports/vcs.ts';

const MAX_BRANCHES = 10;

export interface BranchCandidates {
  branches: string[];
  error: string | null;
}

// "Review Implement — ABC-095 Dark mode" -> "ABC-095": the reviewed task, never the review card's own key.
export function implementKey(title: string | null | undefined, ownKey: string): string | null {
  return (String(title || '').match(/[A-Z][A-Z0-9]+-\d+/g) || []).find((k) => k !== ownKey) || null;
}

// Branch names (without refs/heads/) on origin that contain `key` case-insensitively, sorted, max 10.
// Never throws: a git error comes back as a readable string, and the caller still lets the human type a branch.
export async function branchCandidates(vcs: Vcs, repo: string, key: string | null, opts: { timeoutMs?: number } = {}): Promise<BranchCandidates> {
  if (typeof key !== 'string' || key === '') return { branches: [], error: null };
  let branches: string[];
  try {
    branches = await vcs.remoteBranches(repo, opts);
  } catch (e) {
    return { branches: [], error: (e as Error).message };
  }
  const needle = key.toLowerCase();
  return { branches: branches.filter((b) => b.toLowerCase().includes(needle)).sort().slice(0, MAX_BRANCHES), error: null };
}
