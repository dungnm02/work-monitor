import { QueryClient } from '@tanstack/react-query';

// Server state lives in the Query cache; the SSE stream writes into it (see api/useBoardState.ts).
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: 1, refetchOnWindowFocus: false },
    },
  });
}
