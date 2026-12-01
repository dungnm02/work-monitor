import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BoardState } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, postJson } from '../../api/client';
import { STATE_KEY } from '../../api/useBoardState';
import { DialogProvider } from '../../app/dialog';
import { loadFixture } from '../../board/test-utils';
import { TransitionDialog } from '.';

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  postJson: vi.fn(),
}));

const postMock = vi.mocked(postJson);

// ABC-101 with two proposals: ABC-109 (In Progress → Done) and ABC-114 (To Do → In Progress).
function withProposals(adapter = 'mock'): BoardState {
  const state = loadFixture();
  return {
    ...state,
    jira: { adapter, error: null },
    cards: state.cards.map((c) =>
      c.key === 'ABC-101'
        ? {
            ...c,
            proposals: [
              { issue: 'ABC-109', label: 'Implement', to: 'done' },
              { issue: 'ABC-114', label: 'Self test', to: 'indeterminate' },
            ],
          }
        : c,
    ),
  };
}

function renderDialog(state: BoardState) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(STATE_KEY, state);
  return render(
    <QueryClientProvider client={client}>
      <DialogProvider>
        <TransitionDialog request={{ kind: 'transition', key: 'ABC-101' }} />
      </DialogProvider>
    </QueryClientProvider>,
  );
}

describe('TransitionDialog', () => {
  beforeEach(() => {
    postMock.mockReset();
  });
  afterEach(cleanup);

  it('lists every proposal, all checked, with its current and target status', () => {
    renderDialog(withProposals());
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, true]);
    expect(screen.getByText('Implement · ABC-109: ● In Progress → Done')).toBeInTheDocument();
    expect(screen.getByText('Self test · ABC-114: ○ To Do → In Progress')).toBeInTheDocument();
  });

  it('the parent task row shows the card statusCategory as its current status', () => {
    const state = withProposals();
    state.cards = state.cards.map((c) =>
      c.key === 'ABC-101'
        ? {
            ...c,
            statusCategory: 'new',
            proposals: [...(c.proposals ?? []), { issue: 'ABC-101', label: 'Task (cha)', to: 'indeterminate' }],
          }
        : c,
    );
    renderDialog(state);
    expect(screen.getByText('Task (cha) · ABC-101: ○ To Do → In Progress')).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  });

  it('confirm sends only the checked items', async () => {
    postMock.mockResolvedValue({ ok: true, results: [{ issue: 'ABC-109', ok: true }] });
    renderDialog(withProposals());
    fireEvent.click(screen.getAllByRole('checkbox')[1] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock).toHaveBeenCalledWith('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'done' }] });
  });

  it('confirm is disabled when nothing is checked', () => {
    renderDialog(withProposals());
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
    expect(screen.getByRole('button', { name: 'Ghi lên Jira' })).toBeDisabled();
  });

  it('shows the per-item results: updated, skipped, and a failed item with its error', async () => {
    postMock.mockResolvedValue({
      ok: false,
      results: [
        { issue: 'ABC-109', ok: true },
        { issue: 'ABC-114', ok: false, error: 'Jira từ chối' },
      ],
    });
    renderDialog(withProposals());
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));
    expect(await screen.findByText('Lỗi 1/2 — ABC-114: Jira từ chối')).toBeInTheDocument();
    expect(screen.getByText('đã cập nhật')).toBeInTheDocument();
  });

  it('marks an item the server skipped as already in that state', async () => {
    postMock.mockResolvedValue({ ok: true, results: [{ issue: 'ABC-109', ok: true, skipped: 'đã đúng trạng thái' }] });
    renderDialog(withProposals());
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));
    expect(await screen.findByText('đã đúng trạng thái')).toBeInTheDocument();
  });

  it('agent mode: the button queues the change and the result says so', async () => {
    postMock.mockResolvedValue({ ok: true, queued: true, results: [{ issue: 'ABC-109', ok: true }] });
    renderDialog(withProposals('agent'));
    fireEvent.click(screen.getByRole('button', { name: 'Xếp hàng gửi lên Jira' }));
    expect(await screen.findByText('Đã xếp hàng 1 thay đổi — gửi ở lần đồng bộ tới')).toBeInTheDocument();
  });

  it('a double click sends one request and the button stays disabled while pending', async () => {
    postMock.mockReturnValue(new Promise(() => {}));
    renderDialog(withProposals());
    const confirm = screen.getByRole('button', { name: 'Ghi lên Jira' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ghi lên Jira' })).toBeDisabled());
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it('a refused request shows the server reason and re-enables the button', async () => {
    postMock.mockRejectedValue(new ApiError(400, 'Sub-task không thuộc thẻ này'));
    renderDialog(withProposals());
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));
    expect(await screen.findByText('Sub-task không thuộc thẻ này')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ghi lên Jira' })).toBeEnabled();
  });

  it('a request with no answer offers no retry: Jira may already have changed', async () => {
    postMock.mockRejectedValue(new Error('Hết thời gian chờ'));
    renderDialog(withProposals());
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));
    expect(await screen.findByText(/có thể đã đổi trạng thái/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Thử lại mục lỗi' })).toBeNull();
  });

  it('retry re-sends only the failed items', async () => {
    postMock
      .mockResolvedValueOnce({
        ok: false,
        results: [
          { issue: 'ABC-109', ok: true },
          { issue: 'ABC-114', ok: false, error: 'lỗi tạm' },
        ],
      })
      .mockResolvedValueOnce({ ok: true, results: [{ issue: 'ABC-114', ok: true }] });
    renderDialog(withProposals());
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại mục lỗi' }));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(2));
    expect(postMock).toHaveBeenLastCalledWith('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-114', to: 'indeterminate' }] });
  });
});
