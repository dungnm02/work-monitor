import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { loadFixture, WithDialogs } from './board/test-utils';

// The header measures itself with a ResizeObserver, which jsdom does not have.
class SilentResizeObserver {
  observe() {}
  disconnect() {}
}

// The page reads the live state from GET /api/state and then from the SSE stream.
class SilentEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  close() {}
}

describe('App', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', SilentEventSource);
    vi.stubGlobal('ResizeObserver', SilentResizeObserver);
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify(loadFixture()), { status: 200, headers: { 'Content-Type': 'application/json' } })),
      ),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders the live board from /api/state', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <WithDialogs>
          <App />
        </WithDialogs>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/Sprint 48 \(mock\)/)).toBeInTheDocument();
    const todo = document.querySelector('section[data-col="todo"]') as HTMLElement;
    expect(within(todo).getByText('ABC-102')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Work Monitor' })).toBeInTheDocument();
  });
});
