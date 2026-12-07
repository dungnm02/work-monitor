// The files of a PR tour that the board reads: the reader's marks (tour-state.json) and the verify result (verify.json).
import fs from 'node:fs';
import path from 'node:path';
import { coverageOf, type Coverage, type CoverMark, type TourState, type Verify } from '../board/coverage.ts';
import { parseTour, TOUR_FILE, TOUR_STATE_FILE } from '../board/tour.ts';

export const VERIFY_FILE = 'verify.json';
const COVER_STATES: readonly unknown[] = ['human', 'accepted'];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const stringsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

function coverageMarksOf(value: unknown): Record<string, CoverMark> {
  if (!isRecord(value)) return {};
  const marks: Record<string, CoverMark> = {};
  for (const [hunk, mark] of Object.entries(value)) {
    if (isRecord(mark) && COVER_STATES.includes(mark.state) && typeof mark.at === 'string') {
      marks[hunk] = { state: mark.state as CoverMark['state'], at: mark.at };
    }
  }
  return marks;
}

// The reader's marks; a missing or broken file is an empty state.
export function readTourState(file: string): TourState {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { understood: stringsOf(data?.understood), raised: stringsOf(data?.raised), coverage: coverageMarksOf(data?.coverage) };
  } catch {
    return { understood: [], raised: [], coverage: {} };
  }
}

// The last verify result of a review, or null when none was written or the file is broken.
export function readVerify(dir: string): Verify | null {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, VERIFY_FILE), 'utf8'));
    return isRecord(data) && typeof data.ok === 'boolean' ? (data as unknown as Verify) : null;
  } catch {
    return null;
  }
}

// The coverage of a review card's tour, or null when the tour does not parse.
export function reviewCoverage(dir: string, patch: string | null, reviewedHead: string | null): Coverage | null {
  let text: string;
  try {
    text = fs.readFileSync(path.join(dir, TOUR_FILE), 'utf8');
  } catch {
    return null;
  }
  const tour = parseTour(text, patch);
  if (!tour) return null;
  return coverageOf(tour, readTourState(path.join(dir, TOUR_STATE_FILE)), readVerify(dir), reviewedHead);
}
