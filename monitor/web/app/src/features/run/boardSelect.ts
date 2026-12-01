import { QueryClientContext } from '@tanstack/react-query';
import type { BoardState } from '@work-monitor/shared';
import { useContext, useRef, useSyncExternalStore } from 'react';
import { STATE_KEY } from '../../api/useBoardState';

// Reads a slice of the live board state from the query cache (the SSE stream writes there). A slice equal to the
// previous one (by isEqual) keeps its old value, so a reader does not re-render on every update. Without a QueryClient
// (a card rendered alone, in a test) there is no state and the result is undefined.
export function useBoardSelect<T>(select: (state: BoardState) => T, isEqual: (a: T, b: T) => boolean): T | undefined {
  const client = useContext(QueryClientContext);
  const memo = useRef<{ state: BoardState | undefined; value: T | undefined } | null>(null);

  const subscribe = (onChange: () => void) => (client ? client.getQueryCache().subscribe(onChange) : () => {});
  const getSnapshot = (): T | undefined => {
    const state = client?.getQueryData<BoardState>(STATE_KEY);
    if (memo.current && memo.current.state === state) return memo.current.value;
    const next = state ? select(state) : undefined;
    const prev = memo.current?.value;
    const value = prev !== undefined && next !== undefined && isEqual(prev, next) ? prev : next;
    memo.current = { state, value };
    return value;
  };
  return useSyncExternalStore(subscribe, getSnapshot);
}

export const jsonEqual = <T>(a: T, b: T): boolean => JSON.stringify(a) === JSON.stringify(b);
