// A peer code review's PR tour (docs/13 §5.4 A): the reviewer's tour.json, and the reader's marks in tour-state.json.
import fs from 'node:fs';
import path from 'node:path';
import { TourBody } from '../../../shared/src/api.ts';
import { hunkId, parseTour, TOUR_FILE, TOUR_STATE_FILE, type Tour } from '../board/tour.ts';
import type { createRunner } from '../runner/index.ts';
import { getRoute, postRoute, send, type Route } from '../http/router.ts';

interface TourState { understood: string[]; raised: string[] }
type Runner = ReturnType<typeof createRunner>;

const stringsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

// The reader's marks; a missing or broken file is an empty state.
function readState(file: string): TourState {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { understood: stringsOf(data?.understood), raised: stringsOf(data?.raised) };
  } catch {
    return { understood: [], raised: [] };
  }
}

// Adds or removes one id, so the list never holds it twice.
function withMember(list: string[], id: string, on: boolean): string[] {
  const set = new Set(list);
  if (on) set.add(id);
  else set.delete(id);
  return [...set];
}

// The tour and the state file of a review, or the status and Vietnamese reason why there is none.
function loadTour(runner: Runner, key: string): { tour: Tour; stateFile: string } | { status: number; reason: string } {
  const dir = runner.reviewWorkDir(key);
  let text: string | null = null;
  try {
    text = dir ? fs.readFileSync(path.join(dir, TOUR_FILE), 'utf8') : null;
  } catch { /* no tour.json: the 404 below */ }
  if (dir == null || text == null) return { status: 404, reason: `Thẻ ${key} chưa có tour` };
  const tour = parseTour(text, runner.patch(key));
  if (!tour) return { status: 422, reason: 'tour.json không đọc được (không phải JSON có mảng groups)' };
  return { tour, stateFile: path.join(dir, TOUR_STATE_FILE) };
}

export const tourRoutes: Route[] = [
  getRoute('/api/review/tour', ({ res, url, monitor }) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    const key = url.searchParams.get('key') || '';
    const loaded = loadTour(agent.runner, key);
    if ('reason' in loaded) return send(res, loaded.status, { ok: false, reason: loaded.reason });
    return send(res, 200, { ok: true, tour: loaded.tour, state: readState(loaded.stateFile) });
  }),
  postRoute('/api/review/tour', TourBody, ({ res, monitor }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    const loaded = loadTour(agent.runner, body.key);
    if ('reason' in loaded) return send(res, loaded.status, { ok: false, reason: loaded.reason });
    const { tour, stateFile } = loaded;
    const state = readState(stateFile);
    if (body.understood) {
      const group = body.understood.group;
      if (!tour.groups.some((g) => g.id === group)) return send(res, 400, { ok: false, reason: `Không có nhóm ${group} trong tour` });
      state.understood = withMember(state.understood, group, body.understood.value);
    }
    if (body.raise) {
      const hunk = body.raise.hunk;
      const isListed = tour.groups.some((g) => g.hunks.some((h) => hunkId(h.file, h.newStart) === hunk));
      if (!isListed) return send(res, 400, { ok: false, reason: `Không có hunk ${hunk} trong tour` });
      state.raised = withMember(state.raised, hunk, body.raise.value);
    }
    fs.writeFileSync(stateFile, JSON.stringify(state));
    return send(res, 200, { ok: true, state });
  }),
];
