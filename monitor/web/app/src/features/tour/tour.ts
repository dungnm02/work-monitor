// Shapes of the PR tour's replies (monitor/server/src/routes/tour.ts) and the helpers the tour view needs.

export type TourLabel = 'red' | 'yellow' | 'green';

export interface TourHunk {
  file: string;
  newStart: number;
  label: TourLabel;
  reason: string;
}

export interface TourGroup {
  id: string;
  title: string;
  why: string;
  mermaid: string | null;
  hunks: TourHunk[];
}

export interface Tour {
  purpose: string;
  groups: TourGroup[];
}

// How the reader handled a hunk (docs/13 §5.4 C): read it, or accepted it without reading.
export type CoverState = 'human' | 'accepted';

export interface TourState {
  understood: string[];
  raised: string[];
  coverage: Record<string, { state: CoverState; at: string }>;
}

// The coverage line of the tour dialog and the card chip (monitor/server/src/board/coverage.ts).
export interface TourCoverage {
  line: string;
  complete: boolean;
}

// The last verify run of the PR checkout (monitor/server/src/board/coverage.ts).
export interface TourVerify {
  ok: boolean;
  code: number | null;
  command: string;
  head: string | null;
  at: string;
  tail: string;
}

export interface TourReply {
  ok: true;
  tour: Tour;
  state: TourState;
  coverage: TourCoverage;
  verify: TourVerify | null;
}

export interface TourStateReply {
  ok: true;
  state: TourState;
}

export interface VerifyReply {
  ok: true;
  verify: TourVerify;
}

// The reader's mark: one group understood, one hunk raised (or lowered again), or one hunk's coverage (null clears it).
export type TourMark =
  | { understood: { group: string; value: boolean } }
  | { raise: { hunk: string; value: boolean } }
  | { cover: { hunk: string; state: CoverState | null } };

export const LABEL_TEXT: Record<TourLabel, string> = {
  red: '🔴 Tự đọc',
  yellow: '🟡 Đọc lướt',
  green: '🟢 Lặt vặt',
};

// Same id as the server's hunkId: the raise mark and the state's raised list use it.
export function hunkId(file: string, newStart: number): string {
  return `${file}:${newStart}`;
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

// The body lines of the hunk whose new start is `newStart` in one file's diff, without the @@ line; null when the diff has none.
export function hunkBody(fileText: string, newStart: number): string[] | null {
  const lines = fileText.split('\n');
  const at = lines.findIndex((line) => HUNK_HEADER.exec(line)?.[1] === String(newStart));
  if (at < 0) return null;
  const body: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (line.startsWith('@@ ')) break;
    body.push(line);
  }
  while (body.length > 0 && body[body.length - 1] === '') body.pop();
  return body;
}
