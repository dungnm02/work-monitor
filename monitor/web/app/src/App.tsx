import { useEffect } from 'react';
import { useBoardState } from './api/useBoardState';
import { Board } from './board/Board';
import { Header } from './board/Header';
import { JiraBanner } from './board/JiraBanner';
import { useNotifications } from './features/notify';

export function App() {
  const { state, connected, schemaError } = useBoardState();
  useNotifications(state);

  // Tab title shows how many cards wait for you, as the old board does.
  useEffect(() => {
    const waiting = state ? state.cards.filter((c) => c.column === 'you').length : 0;
    document.title = waiting ? `(${waiting}) Work Monitor` : 'Work Monitor';
  }, [state]);

  return (
    <div className="min-h-screen bg-bg text-text">
      <Header state={state} connected={connected} />
      {schemaError && <div className="mx-6 mt-2.5 rounded-lg border border-warn px-3 py-2 text-xs text-muted">{schemaError}</div>}
      {state && <JiraBanner state={state} />}
      {state ? <Board state={state} /> : <p className="px-6 py-5 text-muted">Đang tải…</p>}
    </div>
  );
}
