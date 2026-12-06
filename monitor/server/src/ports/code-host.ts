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

// A runtime list, not only a type: config.ts validates CODE_HOST without repeating a service name.
export const CODE_HOST_KINDS = ['gh', 'none'] as const;
export type CodeHostKind = (typeof CODE_HOST_KINDS)[number];

export interface CodeHost {
  readonly kind: CodeHostKind;
  readonly capabilities: { pullRequests: boolean };
  // Is gh installed and logged in?
  available(): Promise<{ ok: true } | { ok: false; reason: string }>;
  pullRequests(q: { reviewRequested?: true; author?: '@me'; head?: string }): Promise<PullRequest[]>;
  pullRequestDiff(number: number): Promise<string>;
}
