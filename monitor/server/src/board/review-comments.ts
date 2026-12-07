// Comments a PR review suggests and the board posts (docs/13 §5.1b). Pure: no I/O. Text from an agent's file or from
// the browser is checked here before it reaches the code host.

export const SUGGESTED_COMMENTS_FILE = 'suggested-comments.json';
export const SUBMITTED_REVIEW_FILE = 'submitted-review.json';
export const WRONG_FINDINGS_FILE = 'wrong-findings.json';
export const BLIND_REVIEW_FILE = 'blind.json';
export const COMPARE_FILE = 'compare.json';
export const BLIND_REVIEW_EVENT = 'blind-review';
export const MAX_REVIEW_COMMENTS = 100;
// shortcut: a fixed window of 3 lines; a suggestion may drift a few lines after edits, upgrade if real reviews miss more
const MATCH_LINE_DISTANCE = 3;

const MAX_TEXT_CHARS = 8000;
const SEVERITIES = ['Blocker', 'Major', 'Minor', 'Nit'] as const;
const OUTSIDE_HEADING = '**Comments outside the diff**';
// `@@ -a[,b] +c[,d] @@`: groups are the old count, the new start and the new count; a missing count means 1.
const HUNK_RE = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export type Severity = (typeof SEVERITIES)[number];
export type ReviewEvent = 'COMMENT' | 'REQUEST_CHANGES';

export interface InlineComment {
  path: string;
  line: number;
  body: string;
}

export interface SuggestedComment extends InlineComment {
  id: string;
  severity: Severity;
  suggestion?: string;
}

export interface SuggestedReview {
  event: ReviewEvent;
  summary: string;
  comments: SuggestedComment[];
}

export interface ReviewPayload {
  event: ReviewEvent;
  body: string;
  comments: InlineComment[];
  moved: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isReviewEvent = (value: unknown): value is ReviewEvent => value === 'COMMENT' || value === 'REQUEST_CHANGES';

// Trimmed and capped; anything that is not a string is empty.
function clipText(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, MAX_TEXT_CHARS) : '';
}

// Repo-relative: not absolute and no '..' segment, with either separator (the agent may write Windows paths).
function isRepoPath(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && !/^[\\/]/.test(value) && !value.split(/[\\/]/).includes('..');
}

// A comment the board can post: a repo path, a positive line and a non-empty body. Null for anything else.
export function toInlineComment(value: unknown): InlineComment | null {
  if (!isRecord(value) || !isRepoPath(value.path)) return null;
  if (typeof value.line !== 'number' || !Number.isInteger(value.line) || value.line < 1) return null;
  const body = clipText(value.body);
  return body ? { path: value.path, line: value.line, body } : null;
}

const severityOf = (value: unknown): Severity => SEVERITIES.find((s) => s === value) ?? 'Minor';

// The given id, or c<n> by position; a repeated id gets a numeric suffix so every comment stays addressable.
function uniqueId(given: string, index: number, taken: Set<string>): string {
  const stem = given || `c${index + 1}`;
  let id = stem;
  for (let n = 2; taken.has(id); n += 1) id = `${stem}-${n}`;
  taken.add(id);
  return id;
}

// The agent's file. Bad comments are dropped, unknown fields ignored; null when the text is not a JSON object.
// Only COMMENT or REQUEST_CHANGES come out: anything else, APPROVE included, becomes COMMENT.
export function parseSuggestedComments(text: string): SuggestedReview | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  const entries: unknown[] = Array.isArray(data.comments) ? data.comments : [];
  const comments: SuggestedComment[] = [];
  const ids = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    if (comments.length >= MAX_REVIEW_COMMENTS) break;
    if (!isRecord(entry)) continue;
    const base = toInlineComment(entry);
    if (!base) continue;
    const suggestion = clipText(entry.suggestion);
    comments.push({
      ...base,
      id: uniqueId(typeof entry.id === 'string' ? entry.id.trim() : '', index, ids),
      severity: severityOf(entry.severity),
      ...(suggestion ? { suggestion } : {}),
    });
  }
  return {
    event: data.event === 'REQUEST_CHANGES' ? 'REQUEST_CHANGES' : 'COMMENT',
    summary: clipText(data.summary),
    comments,
  };
}

const count = (text: string | undefined): number => (text === undefined ? 1 : Number(text));

// Per new-side file path, the line numbers a comment can attach to: the context and added lines of each hunk.
// The hunk header counts end a hunk, so an added line such as "++ x" is not read as a file header.
export function commentableLines(patch: string): Map<string, Set<number>> {
  const files = new Map<string, Set<number>>();
  let current: Set<number> | null = null; // null: a deleted file, or before the first file
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of patch.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith('\\')) continue;
      if (line.startsWith('-')) {
        oldLeft -= 1;
        continue;
      }
      if (line.startsWith('+')) newLeft -= 1;
      else {
        oldLeft -= 1;
        newLeft -= 1;
      }
      current?.add(newLine);
      newLine += 1;
      continue;
    }
    if (line.startsWith('+++ ')) {
      const name = line.slice(4).trim();
      if (name === '/dev/null') {
        current = null;
        continue;
      }
      const file = name.replace(/^b\//, '');
      current = files.get(file) ?? new Set<number>();
      files.set(file, current);
      continue;
    }
    const hunk = HUNK_RE.exec(line);
    if (hunk) {
      oldLeft = count(hunk[1]);
      newLine = Number(hunk[2]);
      newLeft = count(hunk[3]);
    }
  }
  return files;
}

// Comments on a line of the diff go inline; the rest move into the body with file:line, so GitHub never rejects them.
// The credit line closes the body and is the only AI note in it (docs/13 §5.1b step 5).
export function buildReviewPayload({ event, summary, comments, patch, harness }: {
  event: string;
  summary: string;
  comments: InlineComment[];
  patch: string;
  harness: string;
}): ReviewPayload {
  if (!isReviewEvent(event)) throw new Error(`Sự kiện review không được phép: ${event}`);
  const lines = commentableLines(patch);
  const isInline = (c: InlineComment): boolean => lines.get(c.path)?.has(c.line) === true;
  const inline = comments.filter(isInline);
  const outside = comments.filter((c) => !isInline(c));
  const outsideBlock = outside.length
    ? [OUTSIDE_HEADING, ...outside.map((c) => `- \`${c.path}:${c.line}\` — ${c.body}`)].join('\n')
    : '';
  const credit = `_Drafted with AI (${harness}), reviewed and edited by the reviewer before posting._`;
  return {
    event,
    body: [summary.trim(), outsideBlock, credit].filter(Boolean).join('\n\n'),
    comments: inline.map((c) => ({ path: c.path, line: c.line, body: c.body })),
    moved: outside.length,
  };
}

// A PR comment as the code host gives it, with only the fields the comparison reads.
export interface PrCommentLike {
  author: string;
  path: string | null;
  line: number | null;
  body: string;
  createdAt: string;
}

export type HumanComment = InlineComment;

export interface Comparison {
  both: { id: string; human: HumanComment }[];
  aiOnly: string[];
  humanOnly: HumanComment[];
}

// Pairs each AI suggestion with one of the viewer's inline comments on the same file within 3 lines, each human comment
// pairing once. Only comments created after the reviewed run count (sinceIso null: all of them).
export function compareFindings(suggested: SuggestedComment[], prComments: PrCommentLike[], viewer: string, sinceIso: string | null): Comparison {
  const since = sinceIso === null ? -Infinity : Date.parse(sinceIso);
  const unpaired: HumanComment[] = prComments.flatMap((c) => (
    c.author === viewer && c.path && c.line != null && Date.parse(c.createdAt) > since
      ? [{ path: c.path, line: c.line, body: c.body }]
      : []
  ));
  const both: Comparison['both'] = [];
  const aiOnly: string[] = [];
  for (const s of suggested) {
    const human = unpaired.find((h) => h.path === s.path && Math.abs(h.line - s.line) <= MATCH_LINE_DISTANCE);
    if (!human) {
      aiOnly.push(s.id);
      continue;
    }
    both.push({ id: s.id, human });
    unpaired.splice(unpaired.indexOf(human), 1);
  }
  return { both, aiOnly, humanOnly: unpaired };
}

// Reveals on the events log: blind = the ones that did not skip, total = all of them (docs/13 §5.4 B).
export function blindCounts(events: { event?: unknown; skipped?: unknown }[]): { blind: number; total: number } {
  const reveals = events.filter((e) => e.event === BLIND_REVIEW_EVENT);
  return { blind: reveals.filter((e) => e.skipped !== true).length, total: reveals.length };
}
