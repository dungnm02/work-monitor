// Code host port (GitHub through gh). Adapters: gh, none (docs/11-external-services.md 4.5).
// The board never pushes or opens a PR; its only write is one review per user click (submitReview).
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
  readonly capabilities: { pullRequests: boolean; review: boolean };
  // Is gh installed and logged in?
  available(): Promise<{ ok: true } | { ok: false; reason: string }>;
  pullRequests(q: { reviewRequested?: true; author?: '@me'; head?: string }): Promise<PullRequest[]>;
  // One PR by URL or number; headSha is set (docs/13 §5.1 step 2).
  pullRequest(urlOrNumber: string | number): Promise<PullRequest>;
  pullRequestDiff(number: number): Promise<string>;
  // Comments already on the PR, oldest first (docs/13 §5.1 step 4); none throws unsupported.
  pullRequestComments(number: number): Promise<PullRequestComment[]>;
  // Login of the user the code host is signed in as; none throws unsupported (docs/13 §5.4 B).
  viewer(): Promise<string>;
  // One review on the PR: Comment or Request changes only, never Approve (docs/13 §5.1b). Inline comments sit on the RIGHT side.
  submitReview(number: number, review: { event: 'COMMENT' | 'REQUEST_CHANGES'; body: string; comments: { path: string; line: number; body: string }[] }): Promise<{ url: string | null }>;
}
