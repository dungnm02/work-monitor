import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBoardState } from './useBoardState';

// Minimal state: enough for the hook. The real shape is covered by monitor/shared tests.
function stateWith(cards: Array<Record<string, unknown>>) {
  return {
    sprint: { name: 'Sprint 48 (mock)' },
    columns: ['todo', 'doing'],
    cards,
    wip: { slots: 0, reviews: 0, limit: 2, reviewLimit: 1, over: false },
  };
}
const card = (extra: Record<string, unknown> = {}) => ({ key: 'ABC-1', title: 'Thẻ một', column: 'todo', phases: [], docs: [], ...extra });

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

let fetchCount = 0;
let serverState = stateWith([card()]);

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(() => useBoardState(), { wrapper });
  const es = FakeEventSource.instances.at(-1);
  if (!es) throw new Error('no EventSource opened');
  return { ...hook, es };
}

describe('useBoardState', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    fetchCount = 0;
    serverState = stateWith([card()]);
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        fetchCount++;
        return Promise.resolve(new Response(JSON.stringify(serverState), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('loads GET /api/state and opens one stream at /api/stream', async () => {
    const { result, es } = setup();
    expect(es.url).toBe('/api/stream');
    await waitFor(() => expect(result.current.state?.cards[0]?.key).toBe('ABC-1'));
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('applies an SSE message to the state', async () => {
    const { result, es } = setup();
    await waitFor(() => expect(result.current.state).toBeDefined());

    act(() => es.onmessage?.({ data: JSON.stringify(stateWith([card({ key: 'ABC-2', title: 'Thẻ mới' })])) }));

    await waitFor(() => expect(result.current.state?.cards.map((c) => c.key)).toEqual(['ABC-2']));
    expect(result.current.schemaError).toBeNull();
  });

  it('flips connected on open and off on error', async () => {
    const { result, es } = setup();
    expect(result.current.connected).toBe(false);

    act(() => es.onopen?.());
    expect(result.current.connected).toBe(true);

    act(() => es.onerror?.());
    expect(result.current.connected).toBe(false);
  });

  it('refreshes the state when the stream (re)opens', async () => {
    const { result, es } = setup();
    await waitFor(() => expect(result.current.state).toBeDefined());
    const before = fetchCount;

    serverState = stateWith([card({ key: 'ABC-9' })]);
    act(() => es.onopen?.());

    await waitFor(() => expect(fetchCount).toBeGreaterThan(before));
    await waitFor(() => expect(result.current.state?.cards[0]?.key).toBe('ABC-9'));
  });

  it('keeps the data and shows a schema warning when a message does not match the schema', async () => {
    const { result, es } = setup();
    await waitFor(() => expect(result.current.state).toBeDefined());

    act(() => es.onmessage?.({ data: JSON.stringify(stateWith([card({ key: 123 })])) }));

    await waitFor(() => expect(result.current.state?.cards[0]?.key).toBe(123));
    expect(result.current.schemaError).toEqual(expect.any(String));
  });

  it('does not warn about an extra unknown field', async () => {
    const { result, es } = setup();
    await waitFor(() => expect(result.current.state).toBeDefined());

    act(() => es.onmessage?.({ data: JSON.stringify(stateWith([card({ newField: true })])) }));

    await waitFor(() => expect(result.current.state?.cards[0]).toHaveProperty('newField', true));
    expect(result.current.schemaError).toBeNull();
  });

  it('closes the stream on unmount', async () => {
    const { unmount, es } = setup();
    unmount();
    expect(es.closed).toBe(true);
  });
});
