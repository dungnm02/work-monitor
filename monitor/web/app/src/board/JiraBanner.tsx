import type { BoardState } from '@work-monitor/shared';

// Shown when the last Jira read failed (the board keeps the last good sprint on screen).
export function JiraBanner({ state }: { state: BoardState }) {
  const syncError = typeof state.jira?.syncError === 'string' ? state.jira.syncError : null;
  const error = [state.jira?.error, syncError].filter(Boolean).join(' · ');
  if (!error) return null;
  return (
    <div
      role="alert"
      className="mx-5 mt-3 rounded-xl bg-[#fee2e2] px-4 py-2.5 text-sm text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]"
    >
      {`Không tải được Jira (${state.jira?.adapter ?? '?'}): ${error}`}
    </div>
  );
}
