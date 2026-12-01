import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type BoardState, BoardStateSchema } from '@work-monitor/shared';
import { useEffect, useMemo, useState } from 'react';
import { getJson } from './client';

export const STATE_KEY = ['state'] as const;
const SCHEMA_WARNING = 'Dữ liệu từ server khác với bản mới — một số thông tin có thể chưa hiện';

export interface BoardStateResult {
  state: BoardState | undefined;
  connected: boolean;
  schemaError: string | null;
}

// Live board state: GET /api/state once, then every SSE message replaces the cached state.
// A payload that does not match the schema is still shown (schema drift must not blank the board); the warning is derived from it.
// Call once per app (App): this opens the one EventSource.
export function useBoardState(): BoardStateResult {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const query = useQuery({
    queryKey: STATE_KEY,
    queryFn: ({ signal }) => getJson<BoardState>('/api/state', undefined, signal),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    const es = new EventSource('/api/stream');
    es.onopen = () => {
      setConnected(true);
      // Anything sent while the stream was down is missed: fetch the current state.
      void queryClient.invalidateQueries({ queryKey: STATE_KEY });
    };
    es.onerror = () => setConnected(false);
    es.onmessage = (ev: MessageEvent<string>) => {
      let data: unknown;
      try {
        data = JSON.parse(ev.data);
      } catch {
        return; // a broken frame is skipped; the next one carries the full state
      }
      queryClient.setQueryData(STATE_KEY, data as BoardState);
    };
    return () => es.close();
  }, [queryClient]);

  const state = query.data;
  const schemaError = useMemo(() => (state && !BoardStateSchema.safeParse(state).success ? SCHEMA_WARNING : null), [state]);
  return { state, connected, schemaError };
}
