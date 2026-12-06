import { useSyncExternalStore } from 'react';
import { ApiError, postJson } from '../../api/client';

// Tracked requests of this page (the old board's `track`): a module store, so cards, the header button and the panel
// all see the same list without a provider. Items are replaced, never mutated, so each change is a new snapshot.
const KEEP = 30; // finished items kept; the oldest finished go first

export interface ActivityItem {
  id: number;
  label: string;
  status: 'running' | 'ok' | 'error';
  detail: string;
  startedAt: number;
  endedAt: number;
  retry: (() => void) | null;
  // A 'Chạy …' item: the server run with the same key replaces it while that run is listed (see ActivityPanel).
  kind?: 'run';
  key?: string;
}

export interface ActivityState {
  items: readonly ActivityItem[];
  open: boolean;
  // False from an error until the panel is opened: drives the ⚠ on the header button.
  seen: boolean;
}

export interface Outcome {
  ok: boolean;
  detail?: string;
  noRetry?: boolean;
  // Successful run start only: description warnings the server wrote to the run log (docs/13 §3).
  warnings?: string[];
}

let state: ActivityState = { items: [], open: false, seen: true };
let seq = 0;
const listeners = new Set<() => void>();

function update(next: Partial<ActivityState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getActivityState(): ActivityState {
  return state;
}

export function useActivityState(): ActivityState {
  return useSyncExternalStore(subscribe, getActivityState);
}

export function setActivityOpen(open: boolean): void {
  update({ open, seen: open ? true : state.seen });
}

export function clearFinished(): void {
  update({ items: state.items.filter((a) => a.status === 'running') });
}

// Drops the oldest finished items beyond KEEP. Running items are never dropped.
function trim(items: readonly ActivityItem[]): ActivityItem[] {
  const finished = items.filter((a) => a.status !== 'running');
  const drop = new Set(finished.slice(0, Math.max(0, finished.length - KEEP)).map((a) => a.id));
  return items.filter((a) => !drop.has(a.id));
}

// Runs `work` as one item. A thrown error becomes an error item. Resolves to the outcome.
export async function track(
  label: string,
  work: () => Promise<Outcome>,
  retry?: () => void,
  meta?: { kind?: 'run'; key?: string },
): Promise<Outcome> {
  const id = ++seq;
  const item: ActivityItem = {
    id,
    label,
    status: 'running',
    detail: '',
    startedAt: Date.now(),
    endedAt: 0,
    retry: retry ?? null,
    ...meta,
  };
  update({ items: [...state.items, item] });

  let out: Outcome;
  try {
    out = await work();
  } catch (err) {
    out = { ok: false, detail: (err instanceof Error && err.message) || 'Lỗi không xác định' };
  }
  const endedAt = Date.now();
  update({
    items: trim(
      state.items.map((a) =>
        a.id === id
          ? {
              ...a,
              status: out.ok ? 'ok' : 'error',
              detail: out.detail ?? '',
              endedAt,
              retry: out.noRetry ? null : a.retry,
            }
          : a,
      ),
    ),
    seen: out.ok ? state.seen : false,
  });
  return out;
}

// Removes a failed item and runs its retry, which adds a fresh item.
export function retryItem(id: number): void {
  const item = state.items.find((a) => a.id === id);
  if (!item) return;
  update({ items: state.items.filter((a) => a.id !== id) });
  item.retry?.();
}

// One POST as an activity item. The server's `reason` is the detail of a refused request.
export function postTracked(
  label: string,
  url: string,
  body: unknown,
  failMsg: string,
  meta?: { kind?: 'run'; key?: string },
): Promise<Outcome> {
  return track(
    label,
    async () => {
      try {
        const reply = await postJson<{ warnings?: unknown }>(url, body);
        const warnings = Array.isArray(reply?.warnings) ? reply.warnings.filter((w): w is string => typeof w === 'string') : [];
        return { ok: true, detail: '', ...(warnings.length ? { warnings } : {}) };
      } catch (err) {
        if (err instanceof ApiError) return { ok: false, detail: err.reason || failMsg };
        throw err;
      }
    },
    () => void postTracked(label, url, body, failMsg, meta),
    meta,
  );
}
