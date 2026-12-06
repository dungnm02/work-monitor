import { useEffect } from 'react';
import { useBoardState } from './api/useBoardState';
import { preloadDialogs } from './app/dialog';
import { Board } from './board/Board';
import { Header } from './board/Header';
import { JiraBanner } from './board/JiraBanner';
import { Skeleton } from './board/Skeleton';
import { ActivityPanel } from './features/activity';
import { NeedsYou } from './features/needs-you';
import { useNotifications } from './features/notify';
import { CommandPalette } from './features/palette';
import { WorklogReminder } from './features/worklog/reminder';

export function App() {
  const { state, connected, schemaError } = useBoardState();
  useNotifications(state);

  // Once the board has rendered, warm the doc dialog's chunk while the browser is idle (1 s later where there is no
  // requestIdleCallback), so the first doc click does not wait for the download.
  const hasState = Boolean(state);
  useEffect(() => {
    if (!hasState) return;
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(() => void preloadDialogs());
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(() => void preloadDialogs(), 1000);
    return () => clearTimeout(id);
  }, [hasState]);

  // Tab title shows how many cards wait for you, as the old board does.
  useEffect(() => {
    const waiting = state ? state.cards.filter((c) => c.column === 'you').length : 0;
    document.title = waiting ? `(${waiting}) Work Monitor` : 'Work Monitor';
  }, [state]);

  return (
    <div className="min-h-screen bg-bg font-sans pb-6 text-text">
      <Header state={state} connected={connected} />
      {schemaError && <div className="mx-5 mt-3 rounded-xl bg-you px-4 py-2.5 text-sm text-you-line">{schemaError}</div>}
      {state && <JiraBanner state={state} />}
      {state ? (
        <div className="flex items-start pl-5">
          {/* Left padding only: the board's own px-5 already spaces it from the tray and the right edge. */}
          <NeedsYou state={state} />
          <div className="min-w-0 flex-1">
            <Board state={state} />
          </div>
        </div>
      ) : (
        <Skeleton />
      )}
      <WorklogReminder state={state} />
      <ActivityPanel />
      <CommandPalette state={state} />
    </div>
  );
}
