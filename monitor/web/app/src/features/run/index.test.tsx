import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { BoardState } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { STATE_KEY } from '../../api/useBoardState';
import { type CardMove, CardMoveProvider } from '../../board/dnd/useCardMoves';
import { loadFixture, WithDialogs } from '../../board/test-utils';
import { clearFinished, getActivityState, setActivityOpen } from '../activity/store';

const postJson = vi.fn();
const getJson = vi.fn();
vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return { ...actual, postJson: (...args: unknown[]) => postJson(...args), getJson: (...args: unknown[]) => getJson(...args) };
});

const { CardActions } = await import('./index');

type CardData = BoardState['cards'][number];

const RUNNER = {
  enabled: true as const,
  repo: '/repo',
  harness: 'claude',
  reviewHarness: 'claude',
  harnesses: ['claude'],
  harnessInfo: {},
  actions: [
    { id: 'analyze', label: 'Phân tích', skill: 'analyzer' },
    { id: 'implement', label: 'Code', skill: 'implementer' },
    { id: 'review', label: 'Review code', skill: 'reviewer' },
  ],
  agents: [
    { name: 'analyzer', actions: ['analyze'], review: false, enabled: true },
    { name: 'implementer', actions: ['implement'], review: false, enabled: true },
    { name: 'reviewer', actions: ['review'], review: true, enabled: false },
  ],
  running: [],
};

function stateWith(runner: unknown = RUNNER): BoardState {
  return { ...loadFixture(), runner } as BoardState;
}

function abc101(patch: Partial<CardData> = {}): CardData {
  const card = loadFixture().cards.find((c) => c.key === 'ABC-101');
  if (!card) throw new Error('fixture has no ABC-101');
  return { ...card, suggest: 'analyze', resumable: ['analyze'], hasLog: true, worktree: true, ...patch };
}

// A review card of Review Implementation in progress: its only action is review.
function reviewCard(patch: Partial<CardData>): CardData {
  return abc101({ type: 'review', column: 'doing', actions: ['review'], suggest: 'review', resumable: [], ...patch });
}

function renderActions(card: CardData, state: BoardState | undefined = stateWith(), move: CardMove | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (state) client.setQueryData(STATE_KEY, state);
  return render(
    <QueryClientProvider client={client}>
      <WithDialogs>
        <CardMoveProvider value={move}>
          <CardActions card={card} />
        </CardMoveProvider>
      </WithDialogs>
    </QueryClientProvider>,
  );
}

describe('CardActions', () => {
  beforeEach(() => {
    postJson.mockReset();
    postJson.mockResolvedValue({ ok: true });
    getJson.mockReset();
    getJson.mockResolvedValue({ branches: [], error: null });
    clearFinished();
    setActivityOpen(false);
  });
  afterEach(cleanup);

  it('renders nothing when the runner is off', () => {
    const { container } = renderActions(abc101(), stateWith({ enabled: false }));
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a Done card', () => {
    const { container } = renderActions(abc101({ column: 'done' }));
    expect(container).toBeEmptyDOMElement();
  });

  it('offers only the actions in card.actions, and none of the suggested or resumable ones outside it', async () => {
    renderActions(abc101({ actions: ['implement'] }));
    expect(screen.queryByRole('button', { name: /Phân tích/ })).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: /Chạy agent/ }), { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Code', 'Đánh dấu đang chờ…']);
  });

  it('asks for the PR branch before a code review and sends it trimmed', async () => {
    renderActions(reviewCard({ reviewKind: 'code' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review code' }));
    const dialog = await screen.findByRole('dialog');
    const run = within(dialog).getByRole('button', { name: 'Chạy' });
    expect(run).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nhánh PR' }), { target: { value: '  feature/ABC-101 ' } });
    expect(run).toBeEnabled();
    fireEvent.click(run);
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(1));
    expect(postJson).toHaveBeenCalledWith('/api/run', expect.objectContaining({ action: 'review', branch: 'feature/ABC-101' }));
  });

  it('prefills the PR branch when origin has exactly one matching branch', async () => {
    getJson.mockResolvedValue({ branches: ['feature/ABC-095-dark-mode'], error: null });
    renderActions(reviewCard({ reviewKind: 'code' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review code' }));
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByRole('textbox', { name: 'Nhánh PR' });
    await vi.waitFor(() => expect(input).toHaveValue('feature/ABC-095-dark-mode'));
    expect(getJson).toHaveBeenCalledWith('/api/pr-branches?key=ABC-101');
    expect(within(dialog).getByRole('button', { name: 'Chạy' })).toBeEnabled();
  });

  it('lists several matching branches as datalist suggestions', async () => {
    const branches = ['feature/ABC-095-dark-mode', 'fix/abc-095-x'];
    getJson.mockResolvedValue({ branches, error: null });
    renderActions(reviewCard({ reviewKind: 'code' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review code' }));
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByRole('combobox', { name: 'Nhánh PR' });
    await vi.waitFor(() => expect(input).toHaveAttribute('list'));
    const list = dialog.querySelector('datalist');
    expect([...(list?.querySelectorAll('option') ?? [])].map((o) => o.getAttribute('value'))).toEqual(branches);
    expect(input).toHaveValue('');
    fireEvent.change(input, { target: { value: 'fix/abc-095-x' } });
    expect(within(dialog).getByRole('button', { name: 'Chạy' })).toBeEnabled();
  });

  it('shows a muted note when the branch lookup fails and still accepts a typed branch', async () => {
    getJson.mockRejectedValueOnce(new ApiError(500, 'git ls-remote lỗi: boom'));
    renderActions(reviewCard({ reviewKind: 'code' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review code' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('git ls-remote lỗi: boom')).toBeInTheDocument();
    const input = within(dialog).getByRole('textbox', { name: 'Nhánh PR' });
    expect(input).toBeEnabled();
    fireEvent.change(input, { target: { value: 'feature/manual' } });
    expect(within(dialog).getByRole('button', { name: 'Chạy' })).toBeEnabled();
  });

  it('shows the PR instead of a branch for a code review when CODE_HOST=gh', async () => {
    getJson.mockResolvedValue({
      pr: {
        number: 95,
        title: 'Dark mode',
        head: 'feature/ABC-095-dark-mode',
        headSha: 'a'.repeat(40),
        url: 'https://github.com/acme/app/pull/95',
      },
      error: null,
    });
    renderActions(
      reviewCard({ reviewKind: 'code', pr: 'https://github.com/acme/app/pull/95' } as Partial<CardData>),
      stateWith({ ...RUNNER, codeHost: 'gh' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Review code' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('textbox', { name: 'Nhánh PR' })).toBeNull();
    expect(await within(dialog).findByText('PR #95 · Dark mode')).toBeInTheDocument();
    expect(within(dialog).getByText(/feature\/ABC-095-dark-mode/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Ghi "force" vào ghi chú/)).toBeInTheDocument();
    expect(getJson).toHaveBeenCalledWith('/api/review-pr?key=ABC-101');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chạy' }));
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(1));
    expect(postJson.mock.calls[0]?.[1]).toMatchObject({ action: 'review' });
    expect(postJson.mock.calls[0]?.[1].branch).toBeUndefined();
  });

  it('shows a gh error as text on the PR card and still lets the run start', async () => {
    getJson.mockResolvedValue({ pr: null, error: 'gh: boom' });
    renderActions(
      reviewCard({ reviewKind: 'code', pr: 'https://github.com/acme/app/pull/95' } as Partial<CardData>),
      stateWith({ ...RUNNER, codeHost: 'gh' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Review code' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('gh: boom')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chạy' }));
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(1));
  });

  it('asks for no branch before a design review', async () => {
    renderActions(reviewCard({ reviewKind: 'design' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review code' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('textbox', { name: 'Nhánh PR' })).toBeNull();
    expect(getJson).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chạy' }));
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(1));
    expect(postJson.mock.calls[0]?.[1]).toMatchObject({ action: 'review' });
    expect(postJson.mock.calls[0]?.[1].branch).toBeUndefined();
  });

  it('shows the suggested action as ↻ when it resumes a session', () => {
    renderActions(abc101());
    const primary = screen.getByRole('button', { name: '↻ Phân tích' });
    expect(primary).toHaveAttribute('title', 'analyzer · Tiếp tục phiên trước');
  });

  it('groups the menu by agent, leaves out disabled agents and adds a new-session group for resumable actions', async () => {
    renderActions(abc101({ resumable: ['analyze', 'implement'] }));
    fireEvent.keyDown(screen.getByRole('button', { name: /Chạy agent/ }), { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    const groups = within(menu).getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['analyzer', 'implementer', 'Phiên mới', 'Đang chờ']);
    expect(within(menu).getByRole('menuitem', { name: /^↻ Phân tích/ })).toHaveTextContent('• Gợi ý');
    expect(within(menu).getByRole('menuitem', { name: '↻ Code' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Phân tích · phiên mới' })).toBeInTheDocument();
    expect(within(menu).queryByText('Review code')).toBeNull();
  });

  it('names each menu group by its step and keeps the skill id as the title', async () => {
    const runner = {
      ...RUNNER,
      actions: [{ id: 'analyze', label: 'Phân tích', skill: 'requirement-analyzer' }],
      agents: [{ name: 'requirement-analyzer', actions: ['analyze'], review: false, enabled: true }],
    };
    renderActions(abc101({ suggest: null, resumable: [] }), stateWith(runner));
    fireEvent.keyDown(screen.getByRole('button', { name: /Chạy agent/ }), { key: 'Enter' });
    const menu = await screen.findByRole('menu');

    expect(within(menu).getByRole('group', { name: 'Phân tích' })).toBeInTheDocument();
    expect(within(menu).getByText('Phân tích', { selector: '[title="requirement-analyzer"]' })).toBeInTheDocument();
  });

  it('moves the card from the Chuyển sang group to a column it is not in', async () => {
    const move = vi.fn(() => Promise.resolve());
    renderActions(abc101({ column: 'todo' }), stateWith(), move);
    fireEvent.keyDown(screen.getByRole('button', { name: /Chạy agent/ }), { key: 'Enter' });
    const group = within(await screen.findByRole('menu')).getByRole('group', { name: 'Chuyển sang' });
    expect(
      within(group)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['AI đang chạy', 'Chờ bạn', 'Bạn đang làm', 'Xong']);

    fireEvent.click(within(group).getByRole('menuitem', { name: 'Chờ bạn' }));

    expect(move).toHaveBeenCalledWith('ABC-101', 'you');
  });

  it('marks the card waiting with the typed reason, and clears it from Hết chờ', async () => {
    renderActions(abc101({ column: 'todo' }));
    fireEvent.keyDown(screen.getByRole('button', { name: /Chạy agent/ }), { key: 'Enter' });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Đánh dấu đang chờ…' }));

    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByRole('textbox', { name: 'Lý do chờ' });
    expect(input).toHaveValue('Chờ review PR');
    fireEvent.change(input, { target: { value: '  Chờ BA  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Đánh dấu' }));
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledWith('/api/wait', { key: 'ABC-101', on: true, reason: 'Chờ BA' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    cleanup();
    renderActions(abc101({ waiting: { reason: 'Chờ review PR', since: '2026-12-01T00:00:00Z' } }));
    fireEvent.keyDown(screen.getByRole('button', { name: /Chạy agent/ }), { key: 'Enter' });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Hết chờ' }));
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledWith('/api/wait', { key: 'ABC-101', on: false }));
  });

  it('toasts the server reason when a wait is refused', async () => {
    postJson.mockRejectedValueOnce(new ApiError(404, 'Không có thẻ ABC-101'));
    renderActions(abc101());
    fireEvent.keyDown(screen.getByRole('button', { name: /Chạy agent/ }), { key: 'Enter' });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Đánh dấu đang chờ…' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Đánh dấu' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không có thẻ ABC-101');
  });

  it('has no Chuyển sang group where the card cannot be moved (outside the board)', async () => {
    renderActions(abc101());
    fireEvent.keyDown(screen.getByRole('button', { name: /Chạy agent/ }), { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('group', { name: 'Chuyển sang' })).toBeNull();
  });

  it('asks for a note before ▶ and posts the run once', async () => {
    renderActions(abc101());
    fireEvent.click(screen.getByRole('button', { name: /Phân tích/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/ABC-101 · Phân tích/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'xem link BA' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chạy' }));
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(1));
    expect(postJson).toHaveBeenCalledWith('/api/run', { key: 'ABC-101', action: 'analyze', note: 'xem link BA', session: undefined });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getActivityState().items.map((a) => a.label)).toEqual(['Chạy analyze · ABC-101']);
  });

  it('sends session new for a fresh-session run from the menu', async () => {
    renderActions(abc101());
    fireEvent.keyDown(screen.getByRole('button', { name: /Chạy agent/ }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Phân tích · phiên mới' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chạy' }));
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(1));
    expect(postJson.mock.calls[0]?.[1]).toMatchObject({ key: 'ABC-101', action: 'analyze', session: 'new' });
  });

  it('disables Review on a review card with a block field and shows the reason', () => {
    renderActions(
      reviewCard({
        missing: [
          {
            issue: 'ABC-112',
            label: 'Review Implement — ABC-095 Dark mode',
            url: 'https://jira.example/browse/ABC-112',
            items: [{ field: 'pr', level: 'block', reason: 'Thiếu PR (link pull request)' }],
          },
        ],
      }),
    );
    expect(screen.getByRole('button', { name: 'Review code' })).toBeDisabled();
    expect(screen.getByText('⛔ Thiếu PR (link pull request) — điền vào ABC-112 trên Jira')).toBeInTheDocument();
  });

  it('toasts the run-start description warnings', async () => {
    postJson.mockResolvedValueOnce({ ok: true, warnings: ['⚠ ABC-101 Phân tích: thiếu BA'] });
    renderActions(abc101());
    fireEvent.click(screen.getByRole('button', { name: /Phân tích/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chạy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('⚠ ABC-101 Phân tích: thiếu BA');
  });

  it('toasts the server reason when a run is refused, besides the activity row', async () => {
    postJson.mockRejectedValueOnce(new ApiError(409, 'Đang chạy rồi'));
    renderActions(abc101());
    fireEvent.click(screen.getByRole('button', { name: /Phân tích/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chạy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Đang chạy rồi');
    expect(getActivityState().items.at(-1)?.status).toBe('error');
  });

  it('shows ⏹ Huỷ while the card runs and posts the cancel', async () => {
    renderActions(abc101({ running: true }));
    expect(screen.queryByRole('button', { name: /▶/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ' }));
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledWith('/api/cancel', { key: 'ABC-101' }));
  });

  it('opens the log dialog from the Log button', () => {
    renderActions(abc101());
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('opens the editor with a tracked POST, and shows the diff button for a worktree', async () => {
    renderActions(abc101());
    fireEvent.click(screen.getByRole('button', { name: 'Editor' }));
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledWith('/api/open-editor', { key: 'ABC-101' }));
    expect(screen.getByRole('button', { name: 'Diff' })).toBeInTheDocument();
  });

  it('hides Diff and Editor without a worktree', () => {
    renderActions(abc101({ worktree: false }));
    expect(screen.queryByRole('button', { name: 'Diff' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editor' })).toBeNull();
  });
});
