// PR tour (docs/13 §5.4 A): the reviewer's tour.json, checked at the trust boundary, and the hunks of diff.patch.
export const TOUR_FILE = 'tour.json';
export const TOUR_STATE_FILE = 'tour-state.json';

const LABELS = ['red', 'yellow', 'green'] as const;
export type TourLabel = (typeof LABELS)[number];
const DEFAULT_LABEL: TourLabel = 'yellow';

export interface TourHunk { file: string; newStart: number; label: TourLabel; reason: string }
export interface TourGroup { id: string; title: string; order: number; why: string; mermaid: string | null; hunks: TourHunk[] }
export interface Tour { purpose: string; groups: TourGroup[] }
export interface PatchHunk { file: string; newStart: number }

const TEXT_MAX = 4000;
const MAX_GROUPS = 50;
const MAX_HUNKS = 500;
const UNASSIGNED_ID = 'unassigned';
const UNASSIGNED_TITLE = 'Chưa xếp nhóm';
const UNASSIGNED_REASON = 'AI did not place this hunk';

const FILE_HEADER_RE = /^diff --git a\/.* b\/(.+)$/;
const HUNK_HEADER_RE = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export const hunkId = (file: string, newStart: number): string => `${file}:${newStart}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value.trim().slice(0, TEXT_MAX) : '');

// The hunks of a unified diff, by the new-file path and the first new line of each @@ header (docs/13 §5.4 A).
export function patchHunks(patch: string): PatchHunk[] {
  const hunks: PatchHunk[] = [];
  let file: string | null = null;
  for (const line of patch.split('\n')) {
    const fileHeader = FILE_HEADER_RE.exec(line);
    if (fileHeader) {
      file = fileHeader[1] ?? null;
      continue;
    }
    const hunk = HUNK_HEADER_RE.exec(line);
    if (hunk && file) hunks.push({ file, newStart: Number(hunk[1]) });
  }
  return hunks;
}

function hunkOf(raw: unknown): TourHunk | null {
  if (!isRecord(raw)) return null;
  const file = text(raw.file);
  const newStart = raw.newStart;
  if (!file || typeof newStart !== 'number' || !Number.isInteger(newStart) || newStart <= 0) return null;
  const label = LABELS.find((l) => l === raw.label) ?? DEFAULT_LABEL;
  return { file, newStart, label, reason: text(raw.reason) };
}

function groupOf(raw: unknown, index: number): TourGroup | null {
  if (!isRecord(raw)) return null;
  const title = text(raw.title);
  if (!title) return null;
  const order = typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : index;
  const hunks = Array.isArray(raw.hunks) ? raw.hunks.map(hunkOf).filter((h): h is TourHunk => h !== null) : [];
  return { id: text(raw.id) || `g${index + 1}`, title, order, why: text(raw.why), mermaid: text(raw.mermaid) || null, hunks };
}

// The tour the reviewer wrote, or null when the text is not JSON with a groups array. With the patch, hunks no group
// lists go into one extra group, so nothing of the diff is hidden.
export function parseTour(raw: string, patch: string | null): Tour | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || !Array.isArray(data.groups)) return null;
  const groups = data.groups
    .map((g, i) => groupOf(g, i))
    .filter((g): g is TourGroup => g !== null)
    .sort((a, b) => a.order - b.order)
    .slice(0, MAX_GROUPS);
  let hunkBudget = MAX_HUNKS;
  for (const group of groups) {
    group.hunks = group.hunks.slice(0, hunkBudget);
    hunkBudget -= group.hunks.length;
  }
  if (patch != null) {
    const listed = new Set(groups.flatMap((g) => g.hunks.map((h) => hunkId(h.file, h.newStart))));
    const hunks: TourHunk[] = patchHunks(patch)
      .filter((h) => !listed.has(hunkId(h.file, h.newStart)))
      .map((h) => ({ ...h, label: 'red', reason: UNASSIGNED_REASON }));
    if (hunks.length) groups.push({ id: UNASSIGNED_ID, title: UNASSIGNED_TITLE, order: Infinity, why: '', mermaid: null, hunks });
  }
  return { purpose: text(data.purpose), groups };
}
