// PR branch suggestions for a code review card: which branches on origin name the task the card reviews.
// Plain Node, no dependencies.
import type { CodeHost, PullRequest } from '../ports/code-host.ts';

const MAX_BRANCHES = 10;

export interface BranchCandidates {
  branches: string[];
  error: string | null;
}

// "Review Implement — ABC-095 Dark mode" -> "ABC-095": the reviewed task, never the review card's own key.
export function implementKey(title: string | null | undefined, ownKey: string): string | null {
  return (String(title || '').match(/[A-Z][A-Z0-9]+-\d+/g) || []).find((k) => k !== ownKey) || null;
}

// Branch names (without refs/heads/) whose PR head contains `key` case-insensitively, sorted, max 10.
// Never throws: a code host error comes back as a readable string, and the caller still lets the human type a branch.
export async function branchCandidates(codeHost: CodeHost, key: string | null): Promise<BranchCandidates> {
  if (typeof key !== 'string' || key === '') return { branches: [], error: null };
  let prs: PullRequest[];
  try {
    prs = await codeHost.pullRequests({ head: key });
  } catch (e) {
    return { branches: [], error: (e as Error).message };
  }
  const branches = [...new Set(prs.map((p) => p.head))].sort().slice(0, MAX_BRANCHES);
  return { branches, error: null };
}
