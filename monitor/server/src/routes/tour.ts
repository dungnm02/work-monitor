// A peer code review's PR tour (docs/13 §5.4 A): the reviewer's tour.json, and the reader's marks in tour-state.json.
import fs from 'node:fs';
import path from 'node:path';
import { TourBody, VerifyBody } from '../../../shared/src/api.ts';
import { coverageOf, type TourState } from '../board/coverage.ts';
import { hunkId, parseTour, TOUR_FILE, TOUR_STATE_FILE, type Tour } from '../board/tour.ts';
import type { createRunner } from '../runner/index.ts';
import { readTourState, readVerify } from '../runner/tour-files.ts';
import { getRoute, postRoute, send, type Route } from '../http/router.ts';

type Runner = ReturnType<typeof createRunner>;

// Adds or removes one id, so the list never holds it twice.
function withMember(list: string[], id: string, on: boolean): string[] {
  const set = new Set(list);
  if (on) set.add(id);
  else set.delete(id);
  return [...set];
}

const hasHunk = (tour: Tour, hunk: string): boolean => tour.groups.some((g) => g.hunks.some((h) => hunkId(h.file, h.newStart) === hunk));

// The tour, its state file and its review dir, or the status and Vietnamese reason why there is none.
function loadTour(runner: Runner, key: string): { tour: Tour; dir: string; stateFile: string } | { status: number; reason: string } {
  const dir = runner.patchDir(key);
  let text: string | null = null;
  try {
    text = dir ? fs.readFileSync(path.join(dir, TOUR_FILE), 'utf8') : null;
  } catch { /* no tour.json: the 404 below */ }
  if (dir == null || text == null) return { status: 404, reason: `Thẻ ${key} chưa có tour` };
  const tour = parseTour(text, runner.patch(key));
  if (!tour) return { status: 422, reason: 'tour.json không đọc được (không phải JSON có mảng groups)' };
  return { tour, dir, stateFile: path.join(dir, TOUR_STATE_FILE) };
}

export const tourRoutes: Route[] = [
  getRoute('/api/review/tour', ({ res, url, monitor }) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    const key = url.searchParams.get('key') || '';
    const loaded = loadTour(agent.runner, key);
    if ('reason' in loaded) return send(res, loaded.status, { ok: false, reason: loaded.reason });
    const state = readTourState(loaded.stateFile);
    const reviewedHead = agent.runner.reviewedHead(key)?.sha ?? null;
    const verify = readVerify(loaded.dir);
    return send(res, 200, { ok: true, tour: loaded.tour, state, coverage: coverageOf(loaded.tour, state, verify, reviewedHead), verify });
  }),
  postRoute('/api/review/tour', TourBody, ({ res, monitor }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    const loaded = loadTour(agent.runner, body.key);
    if ('reason' in loaded) return send(res, loaded.status, { ok: false, reason: loaded.reason });
    const { tour, stateFile } = loaded;
    const state: TourState = readTourState(stateFile);
    if (body.understood) {
      const group = body.understood.group;
      if (!tour.groups.some((g) => g.id === group)) return send(res, 400, { ok: false, reason: `Không có nhóm ${group} trong tour` });
      state.understood = withMember(state.understood, group, body.understood.value);
    }
    if (body.raise) {
      const hunk = body.raise.hunk;
      if (!hasHunk(tour, hunk)) return send(res, 400, { ok: false, reason: `Không có hunk ${hunk} trong tour` });
      state.raised = withMember(state.raised, hunk, body.raise.value);
    }
    if (body.cover) {
      const { hunk, state: mark } = body.cover;
      if (!hasHunk(tour, hunk)) return send(res, 400, { ok: false, reason: `Không có hunk ${hunk} trong tour` });
      if (mark) state.coverage[hunk] = { state: mark, at: new Date().toISOString() };
      else delete state.coverage[hunk];
    }
    fs.writeFileSync(stateFile, JSON.stringify(state));
    return send(res, 200, { ok: true, state });
  }),
  // The 🟢 evidence (docs/13 §5.4 C): the command comes from RUNNER_VERIFY_CMD, never from the request.
  postRoute('/api/review/verify', VerifyBody, async ({ res, monitor }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    if (agent.runner.isVerifying(body.key)) return send(res, 409, { ok: false, reason: `${body.key} đang chạy verify` });
    const verify = await agent.runner.verifyReview(body.key);
    if (!verify) return send(res, 404, { ok: false, reason: `Thẻ ${body.key} chưa có worktree review` });
    return send(res, 200, { ok: true, verify });
  }),
];
