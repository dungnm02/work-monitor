import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BoardState } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogHost, DialogProvider } from '../../app/dialog';
import { loadFixture } from '../../board/test-utils';
import { WorklogReminder } from './reminder';
import { resetWorklogStore, showToast } from './store';

const api = vi.hoisted(() => ({
  getJson: vi.fn<(url: string, schema?: unknown, signal?: AbortSignal) => Promise<unknown>>(),
  postJson: vi.fn<(url: string, body: unknown, signal?: AbortSignal) => Promise<unknown>>(),
}));
vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  getJson: api.getJson,
  postJson: api.postJson,
}));

// A step end: the card moves to `column` with a new `since` (the old board prompts once per key|since).
function withStep(state: BoardState, column: string, since: string): BoardState {
  return { ...state, cards: state.cards.map((c) => (c.key === 'ABC-101' ? { ...c, column, since } : c)) } as BoardState;
}

function renderReminder(state: BoardState | undefined) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (s: BoardState | undefined) => (
    <QueryClientProvider client={client}>
      <DialogProvider>
        <WorklogReminder state={s} />
        <DialogHost />
      </DialogProvider>
    </QueryClientProvider>
  );
  const view = render(ui(state));
  return { rerender: (s: BoardState) => view.rerender(ui(s)) };
}

const draftHours = (hours: number) => ({
  ok: true,
  key: 'ABC-101',
  date: '2026-12-01',
  dates: ['2026-12-01'],
  hours,
  started: null,
  oe: 8,
  logged: 6,
  loggedTotal: null,
  remaining: 3,
  targets: [{ key: 'ABC-101', label: 'Task (cha)', statusCategory: 'indeterminate', oe: 8, logged: 6, remaining: 3 }],
  target: 'ABC-101',
});

describe('WorklogReminder', () => {
  beforeEach(() => {
    resetWorklogStore();
    api.getJson.mockReset();
    api.postJson.mockReset();
    api.getJson.mockResolvedValue(draftHours(1.5));
  });
  afterEach(cleanup);

  it('asks to log after a step ends, with the draft hours of the day', async () => {
    const state = loadFixture();
    const { rerender } = renderReminder(state);
    await act(async () => rerender(withStep(state, 'done', 'T1')));

    expect(await screen.findByRole('status')).toHaveTextContent('Log 1.5h cho ABC-101?');
    expect(api.getJson).toHaveBeenCalledWith('/api/worklog-draft?key=ABC-101', expect.anything());
  });

  it('never prompts for the first state the page loads', async () => {
    renderReminder(withStep(loadFixture(), 'done', 'T1'));
    await act(async () => {});
    expect(api.getJson).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a dismissed prompt stays dismissed until the draft grows by 0.25 h', async () => {
    const state = loadFixture();
    const { rerender } = renderReminder(state);
    await act(async () => rerender(withStep(state, 'done', 'T1')));
    await screen.findByRole('status');
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ qua' }));
    expect(screen.queryByRole('status')).toBeNull();

    // A new step end with the same draft (1.5 h, dismissed at 1.5 h): no prompt.
    await act(async () => rerender(withStep(state, 'doing', 'T1')));
    await act(async () => rerender(withStep(state, 'done', 'T2')));
    await act(async () => {});
    expect(screen.queryByRole('status')).toBeNull();

    // A new step end after the draft grew by 0.25 h: prompts again.
    api.getJson.mockResolvedValue(draftHours(1.75));
    await act(async () => rerender(withStep(state, 'doing', 'T2')));
    await act(async () => rerender(withStep(state, 'done', 'T3')));
    expect(await screen.findByRole('status')).toHaveTextContent('Log 1.75h cho ABC-101?');
  });

  it('Log in the prompt opens the worklog dialog for that card', async () => {
    const state = loadFixture();
    const { rerender } = renderReminder(state);
    await act(async () => rerender(withStep(state, 'done', 'T1')));
    fireEvent.click(await screen.findByRole('button', { name: 'Log' }));

    expect(await screen.findByText('⏱ Log giờ · ABC-101')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows a toast for a result and clears it after 5 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderReminder(undefined);
    await act(async () => showToast('Đã log 1h cho ABC-109 (ABC-101)', true));
    expect(screen.getByText('Đã log 1h cho ABC-109 (ABC-101)')).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(screen.queryByText('Đã log 1h cho ABC-109 (ABC-101)')).toBeNull();
    vi.useRealTimers();
  });
});
