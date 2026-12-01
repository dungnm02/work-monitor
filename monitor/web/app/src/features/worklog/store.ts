import { useSyncExternalStore } from 'react';

// Worklog state the dialog and the reminder share: POSTs in flight (key|date).
// Module-level like the old board's: a reload clears it. Dismissals of the prompt are kept in `dismissed`.
interface StoreState {
  pending: ReadonlySet<string>;
}

const listeners = new Set<() => void>();
let state: StoreState = { pending: new Set() };

// key|date → hours shown when the user dismissed the prompt.
export const dismissed = new Map<string, number>();

function update(next: Partial<StoreState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useWorklogStore(): StoreState {
  return useSyncExternalStore(subscribe, () => state);
}

export function isPending(id: string): boolean {
  return state.pending.has(id);
}

export function markPending(id: string, on: boolean): void {
  const pending = new Set(state.pending);
  if (on) pending.add(id);
  else pending.delete(id);
  update({ pending });
}

// Tests only: a clean store per test.
export function resetWorklogStore(): void {
  dismissed.clear();
  update({ pending: new Set() });
}
