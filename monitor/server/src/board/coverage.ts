// The coverage ledger of a PR tour (docs/13 §5.4 C): which hunks the human read or accepted, and which 🟢 hunks the machine verified.
import { hunkId, type Tour } from './tour.ts';

export interface CoverMark { state: 'human' | 'accepted'; at: string }
// tour-state.json: the reader's marks; coverage is keyed by hunk id.
export interface TourState { understood: string[]; raised: string[]; coverage: Record<string, CoverMark> }
// verify.json: the verify command's result on the PR checkout, for the reviewed head.
export interface Verify { ok: boolean; code: number | null; command: string; head: string | null; at: string; tail: string }
export interface Coverage {
  hunks: number;
  red: { total: number; done: number };
  green: { total: number; verified: number };
  accepted: number;
  open: number;
  complete: boolean;
  line: string;
}

// Counts how many hunks of the tour the reader has handled. A raised hunk counts as red whatever its label.
export function coverageOf(tour: Tour, state: TourState, verify: Verify | null, reviewedHead: string | null): Coverage {
  const raised = new Set(state.raised);
  const verifyPasses = verify?.ok === true && reviewedHead !== null && verify.head === reviewedHead;
  const result: Coverage = { hunks: 0, red: { total: 0, done: 0 }, green: { total: 0, verified: 0 }, accepted: 0, open: 0, complete: false, line: '' };
  let yellowOpen = 0;
  for (const hunk of tour.groups.flatMap((g) => g.hunks)) {
    const id = hunkId(hunk.file, hunk.newStart);
    const mark = state.coverage[id]?.state;
    const label = raised.has(id) ? 'red' : hunk.label;
    result.hunks++;
    let handled: boolean;
    if (label === 'green') {
      handled = verifyPasses && hunk.reason !== '';
      result.green.total++;
      if (handled) result.green.verified++;
    } else {
      handled = mark === 'human' || mark === 'accepted';
      if (label === 'red') {
        result.red.total++;
        if (mark === 'human') result.red.done++;
      }
      if (mark === 'accepted') result.accepted++;
    }
    if (!handled) {
      result.open++;
      if (label === 'yellow') yellowOpen++;
    }
  }
  result.complete = result.open === 0;
  result.line = `${result.hunks} hunk · 🔴 ${result.red.done}/${result.red.total} · 🟢 ${result.green.verified} (verify pass) · 🟡 ${yellowOpen} chưa xử lý`;
  return result;
}
