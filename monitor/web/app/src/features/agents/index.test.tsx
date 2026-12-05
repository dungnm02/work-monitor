import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { BoardState } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getJson, postJson } from '../../api/client';
import { STATE_KEY } from '../../api/useBoardState';
import { DialogHost, DialogProvider } from '../../app/dialog';
import { ToastProvider } from '../../app/toast';
import { loadFixture } from '../../board/test-utils';
import { AgentsDialog } from '.';

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  getJson: vi.fn(),
  postJson: vi.fn(),
}));

const postMock = vi.mocked(postJson);
const getMock = vi.mocked(getJson);

// Two skills with actions (one on a harness the board cannot restrict), one without actions.
function withRunner(agents: NonNullable<Extract<NonNullable<BoardState['runner']>, { enabled: true }>['agents']> = AGENTS): BoardState {
  const state = loadFixture();
  return {
    ...state,
    runner: {
      enabled: true,
      repo: '/repo',
      harness: 'claude',
      reviewHarness: 'claude',
      harnesses: ['claude', 'codex'],
      harnessInfo: {
        claude: { scoped: false, summary: null },
        codex: { scoped: true, summary: null },
      },
      actions: [
        { id: 'analyze', label: 'Phân tích', skill: 'requirement-analyzer' },
        { id: 'review', label: 'Review code', skill: 'reviewer' },
      ],
      agents,
      running: [],
    },
  };
}

const AGENTS = [
  {
    name: 'reviewer',
    description: 'Review code',
    actions: ['review'],
    review: true,
    enabled: true,
    harness: 'claude',
    defaultHarness: 'claude',
    model: null,
  },
  {
    name: 'requirement-analyzer',
    description: 'Phân tích yêu cầu',
    actions: ['analyze'],
    review: false,
    enabled: true,
    harness: 'codex',
    defaultHarness: 'claude',
    model: 'o3',
  },
  {
    name: 'plan-writer',
    description: 'Viết plan',
    actions: [],
    review: false,
    enabled: false,
    harness: null,
    defaultHarness: 'claude',
    model: null,
  },
];

function renderAgents(state: BoardState = withRunner()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(STATE_KEY, state);
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <DialogProvider>
          <AgentsDialog request={{ kind: 'agents' }} />
          <DialogHost />
        </DialogProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function rowOf(name: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-agent="${name}"]`);
  if (!row) throw new Error(`no row for ${name}`);
  return row;
}

describe('AgentsDialog', () => {
  beforeEach(() => {
    postMock.mockReset();
    postMock.mockResolvedValue({ ok: true });
    getMock.mockReset();
  });
  afterEach(() => cleanup());

  it('shows one row per skill with its actions, and the harness warning once at the top', () => {
    renderAgents();

    const reviewer = rowOf('reviewer');
    expect(within(reviewer).getByText('Review code', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText(/Quyền do claude tự quyết/)).toBeInTheDocument();
    expect(screen.getByText(/Chưa khai báo — chạy setup theo monitor\/AGENT-SETUP.md/)).toBeInTheDocument();
    expect(within(reviewer).getByText('⚠ quyền do harness')).toBeInTheDocument();

    // codex is scoped: no warning on its row.
    expect(within(rowOf('requirement-analyzer')).queryByText(/quyền do harness/)).toBeNull();
  });
  it('shows the no-action line and no controls for a skill without actions', () => {
    renderAgents();

    const planner = rowOf('plan-writer');
    expect(within(planner).getByText('Chưa có nút trên board')).toBeInTheDocument();
    expect(within(planner).queryByLabelText('Harness · plan-writer')).toBeNull();
    expect(within(planner).queryByLabelText('Model · plan-writer')).toBeNull();
  });

  it('says so when there are no skills', () => {
    renderAgents(withRunner([]));

    expect(screen.getByText('Không có skill nào trong thư mục skills.')).toBeInTheDocument();
  });

  it('saves the model on blur with the same body as the old board', async () => {
    renderAgents();

    const model = within(rowOf('reviewer')).getByLabelText('Model · reviewer');
    fireEvent.change(model, { target: { value: '  sonnet ' } });
    fireEvent.blur(model);

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    // The default harness is stored as '' (the file keeps nothing for the default).
    expect(postMock).toHaveBeenCalledWith('/api/agents', { name: 'reviewer', harness: '', model: 'sonnet', agent: '', enabled: true });
  });

  it('saves the harness agent name on blur', async () => {
    renderAgents();

    const agent = within(rowOf('reviewer')).getByLabelText('Agent của harness (tuỳ chọn)');
    fireEvent.change(agent, { target: { value: ' build ' } });
    fireEvent.blur(agent);

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock).toHaveBeenCalledWith('/api/agents', { name: 'reviewer', harness: '', model: '', agent: 'build', enabled: true });
  });

  it('saves a changed harness and enabled flag right away', async () => {
    renderAgents();

    const row = rowOf('requirement-analyzer');
    fireEvent.change(within(row).getByLabelText('Harness · requirement-analyzer'), { target: { value: 'claude' } });
    await waitFor(() =>
      expect(postMock).toHaveBeenLastCalledWith('/api/agents', {
        name: 'requirement-analyzer',
        harness: 'claude',
        model: 'o3',
        agent: '',
        enabled: true,
      }),
    );

    fireEvent.click(within(row).getByLabelText('Bật'));
    await waitFor(() =>
      expect(postMock).toHaveBeenLastCalledWith('/api/agents', {
        name: 'requirement-analyzer',
        harness: 'claude',
        model: 'o3',
        agent: '',
        enabled: false,
      }),
    );
  });

  it('shows the server reason and puts the controls back when a save is refused', async () => {
    postMock.mockRejectedValueOnce(new ApiError(400, 'Model không hợp lệ: x y'));
    renderAgents();

    const model = within(rowOf('requirement-analyzer')).getByLabelText('Model · requirement-analyzer');
    fireEvent.change(model, { target: { value: 'x y' } });
    fireEvent.blur(model);

    expect(await screen.findByRole('alert')).toHaveTextContent('Model không hợp lệ: x y');
    await waitFor(() => expect(within(rowOf('requirement-analyzer')).getByLabelText('Model · requirement-analyzer')).toHaveValue('o3'));
  });

  it('opens the skill editor for the row with Sửa skill', async () => {
    getMock.mockResolvedValue({ ok: true, name: 'reviewer', version: 'v1', description: 'd', preamble: '', sections: [] });
    renderAgents();

    fireEvent.click(within(rowOf('reviewer')).getByRole('button', { name: 'Sửa skill' }));

    expect(await screen.findByLabelText('Description')).toBeInTheDocument();
    expect(getMock).toHaveBeenCalledWith('/api/skill?name=reviewer', undefined, expect.anything());
  });
});
