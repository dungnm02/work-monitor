// Code host port (GitHub through gh). Adapters: gh, none (docs/11-external-services.md 4.5).
// Read only: the board never pushes, opens a PR or comments on GitHub.
export interface PullRequest {
  number: number;
  title: string;
  head: string;
  base: string;
  url: string;
  author: string;
  draft: boolean;
  // Head commit: pullRequest() always sets it; list entries may not carry it.
  headSha?: string;
}

// One comment already on the PR: an inline review comment, a review body, or a general issue comment.
export interface PullRequestComment {
  author: string;
  path: string | null;
  line: number | null;
  body: string;
  createdAt: string;
  kind: 'review' | 'inline' | 'issue';
}

// A runtime list, not only a type: config.ts validates CODE_HOST without repeating a service name.
export const CODE_HOST_KINDS = ['gh', 'none'] as const;
export type CodeHostKind = (typeof CODE_HOST_KINDS)[number];

export interface CodeHost {
  readonly kind: CodeHostKind;
  readonly capabilities: { pullRequests: boolean };
  // Is gh installed and logged in?
  available(): Promise<{ ok: true } | { ok: false; reason: string }>;
  pullRequests(q: { reviewRequested?: true; author?: '@me'; head?: string }): Promise<PullRequest[]>;
  // One PR by URL or number; headSha is set (docs/13 §5.1 step 2).
  pullRequest(urlOrNumber: string | number): Promise<PullRequest>;
  pullRequestDiff(number: number): Promise<string>;
  // Comments already on the PR, oldest first (docs/13 §5.1 step 4); none throws unsupported.
  pullRequestComments(number: number): Promise<PullRequestComment[]>;
}
