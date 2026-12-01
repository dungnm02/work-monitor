import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogHost, DialogProvider, type DialogRequest, useDialog } from '../../app/dialog';

const api = vi.hoisted(() => ({ getText: vi.fn<(url: string, signal?: AbortSignal) => Promise<string>>() }));
vi.mock('../../api/client', () => ({ getText: api.getText }));

function Opener({ request, label }: { request: DialogRequest; label: string }) {
  const { open } = useDialog();
  return (
    <button type="button" onClick={() => open(request)}>
      {label}
    </button>
  );
}

function renderLog(key: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DialogProvider>
        <Opener request={{ kind: 'log', key }} label="mở log" />
        <DialogHost />
      </DialogProvider>
    </QueryClientProvider>,
  );
}

// jsdom has no layout: give the log <pre> a scrollable geometry and a scrollTop that keeps its value.
function fakeScroll(pre: HTMLElement, height: { scrollHeight: number; clientHeight: number }) {
  let top = 0;
  Object.defineProperty(pre, 'scrollHeight', { configurable: true, get: () => height.scrollHeight });
  Object.defineProperty(pre, 'clientHeight', { configurable: true, get: () => height.clientHeight });
  Object.defineProperty(pre, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => (top = v) });
  return {
    scrollTo: (v: number) => {
      top = v;
      pre.dispatchEvent(new Event('scroll'));
    },
  };
}

describe('LogDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getText.mockReset();
    api.getText.mockResolvedValue('línea 1\nlínea 2');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('loads the log of the requested card, not of a dialog key that React would drop', async () => {
    renderLog('ABC-101');
    await act(async () => screen.getByText('mở log').click());

    expect(await screen.findByText(/línea 2/)).toBeInTheDocument();
    expect(api.getText).toHaveBeenCalledWith('/api/log?key=ABC-101', expect.anything());
  });

  it('refetches every 2 s while open', async () => {
    renderLog('ABC-101');
    await act(async () => screen.getByText('mở log').click());
    await screen.findByText(/línea 2/);
    const calls = api.getText.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(api.getText.mock.calls.length).toBeGreaterThan(calls);
  });

  it('keeps the scroll at the bottom only when the reader was already there', async () => {
    api.getText.mockResolvedValue('a\nb');
    renderLog('ABC-101');
    await act(async () => screen.getByText('mở log').click());
    await waitFor(() => expect(document.querySelector('pre')?.textContent).toBe('a\nb'));
    const pre = document.querySelector('pre') as HTMLElement;
    const geometry = { scrollHeight: 1000, clientHeight: 100 };
    const scroll = fakeScroll(pre, geometry);

    // Reader at the bottom: new text scrolls to the new bottom.
    scroll.scrollTo(900);
    api.getText.mockResolvedValue('a\nb\nc');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(pre.textContent).toBe('a\nb\nc'));
    expect(pre.scrollTop).toBe(geometry.scrollHeight);

    // Reader scrolled up: new text leaves the position alone.
    scroll.scrollTo(300);
    geometry.scrollHeight = 1200;
    api.getText.mockResolvedValue('a\nb\nc\nd');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(pre.textContent).toBe('a\nb\nc\nd'));
    expect(pre.scrollTop).toBe(300);
  });
});
