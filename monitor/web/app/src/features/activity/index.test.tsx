import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BoardState } from '@work-monitor/shared';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STATE_KEY } from '../../api/useBoardState';
import { loadFixture } from '../../board/test-utils';
import { ActivityButton, ActivityPanel } from './index';
import { clearFinished, getActivityState, setActivityOpen, track } from './store';

// Renders with a QueryClient holding `state` (the panel and the button read the runner from the query cache).
function renderWith(ui: ReactNode, state?: BoardState) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (state) client.setQueryData(STATE_KEY, state);
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const now = new Date().toISOString();
const RUNNING_STATE = {
  ...loadFixture(),
  runner: {
    enabled: true,
    actions: [{ id: 'analyze', label: 'Phân tích', skill: 'analyzer' }],
    running: [{ key: 'ABC-101', action: 'analyze', harness: 'claude', startedAt: now, lastOutputAt: now, silent: false }],
  },
} as unknown as BoardState;

describe('activity panel and button', () => {
  beforeEach(() => {
    clearFinished();
    setActivityOpen(false);
  });
  afterEach(() => {
    cleanup();
    clearFinished();
    setActivityOpen(false);
  });

  it('shows the plain label with nothing running, and the count while the server runs something', () => {
    renderWith(<ActivityButton />, RUNNING_STATE);
    expect(screen.getByRole('button', { name: '⏳ Tiến trình (1)' })).toBeInTheDocument();
    cleanup();
    renderWith(<ActivityButton />, loadFixture());
    expect(screen.getByRole('button', { name: '✓ Tiến trình' })).toBeInTheDocument();
  });

  it('flags an unseen error with ⚠, and the panel opening clears it', async () => {
    renderWith(<ActivityButton />);
    await act(async () => {
      await track('Chạy', async () => ({ ok: false, detail: 'x' }));
    });
    expect(screen.getByRole('button', { name: /Tiến trình ⚠/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Tiến trình/ }));
    expect(getActivityState().open).toBe(true);
    expect(screen.getByRole('button', { name: '✓ Tiến trình' })).toBeInTheDocument();
  });

  it('the button toggles the panel', () => {
    renderWith(<ActivityButton />);
    fireEvent.click(screen.getByRole('button', { name: /Tiến trình/ }));
    expect(getActivityState().open).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Tiến trình/ }));
    expect(getActivityState().open).toBe(false);
  });

  it('renders nothing while the panel is closed', () => {
    const { container } = renderWith(<ActivityPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists the server run and the tracked items, and says so when empty', async () => {
    renderWith(<ActivityPanel />, RUNNING_STATE);
    act(() => setActivityOpen(true));
    expect(screen.getByText('▶ Phân tích · ABC-101 (claude)')).toBeInTheDocument();
    await act(async () => {
      await track('Mở editor · ABC-101', async () => ({ ok: true, detail: '' }));
    });
    expect(screen.getByText('Mở editor · ABC-101')).toBeInTheDocument();
  });

  it('shows the empty text, and "Xoá mục đã xong" clears finished items only', async () => {
    renderWith(<ActivityPanel />);
    act(() => setActivityOpen(true));
    expect(screen.getByText('Chưa có tiến trình nào.')).toBeInTheDocument();
    await act(async () => {
      await track('Lưu agent x', async () => ({ ok: true, detail: '' }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xoá mục đã xong' }));
    expect(screen.queryByText('Lưu agent x')).toBeNull();
    expect(screen.getByText('Chưa có tiến trình nào.')).toBeInTheDocument();
  });

  it('shows the detail of a failed item and its Thử lại button runs the retry', async () => {
    renderWith(<ActivityPanel />);
    act(() => setActivityOpen(true));
    let calls = 0;
    await act(async () => {
      await track(
        'Chạy analyze · ABC-101',
        async () => ({ ok: false, detail: 'Đã đủ slot' }),
        () => {
          calls += 1;
        },
      );
    });
    expect(screen.getByText('Đã đủ slot')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(calls).toBe(1);
  });
});
