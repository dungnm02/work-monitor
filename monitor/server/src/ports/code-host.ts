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
}

export interface CodeHost {
  readonly kind: 'gh' | 'none';
  readonly capabilities: { pullRequests: boolean };
  // Is gh installed and logged in?
  available(): Promise<{ ok: true } | { ok: false; reason: string }>;
  pullRequests(q: { reviewRequested?: true; author?: '@me'; head?: string }): Promise<PullRequest[]>;
  pullRequestDiff(number: number): Promise<string>;
}
