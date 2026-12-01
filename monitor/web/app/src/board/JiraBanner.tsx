import type { BoardState } from '@work-monitor/shared';

// Shown when the last Jira read failed (the board keeps the last good sprint on screen).
export function JiraBanner({ state }: { state: BoardState }) {
  const syncError = typeof state.jira?.syncError === 'string' ? state.jira.syncError : null;
  const error = [state.jira?.error, syncError].filter(Boolean).join(' · ');
  if (!error) return null;
  return (
    <div role="alert" className="mx-6 mt-2.5 rounded-lg bg-danger px-3 py-2 text-on-accent">
      {`Không tải được Jira (${state.jira?.adapter ?? '?'}): ${error}`}
    </div>
  );
}
