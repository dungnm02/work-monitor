import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STATE_KEY } from '../api/useBoardState';
import { loadFixture } from '../board/test-utils';
import { DialogHost, DialogProvider, preloadDialogs, useDialog } from './dialog';

// The report dialog loads /api/report; keep it pending so only the dialog's title is checked here.
vi.mock('../api/client', () => ({ getText: () => new Promise<string>(() => {}) }));

// The doc dialog stands in for a real one: it starts work tied to an AbortSignal, as the real features will.
const seen = vi.hoisted(() => ({ aborted: [] as string[] }));
vi.mock('../features/doc', async () => {
  const React = await import('react');
  function DocDialog({ request }: { request: { key: string; file: string } }) {
    const { key, file } = request;
    React.useEffect(() => {
      const controller = new AbortController();
      controller.signal.addEventListener('abort', () => seen.aborted.push(file));
      return () => controller.abort();
    }, [file]);
    return (
      <p>
        tài liệu {file} của {key}
      </p>
    );
  }
  return { DocDialog };
});

// The card and worklog dialogs stand in for the real ones: the drawer's tabs are what is tested here.
vi.mock('../features/card', () => ({
  CardDialog: ({ request }: { request: { key: string } }) => <p>tổng quan {request.key}</p>,
}));
vi.mock('../features/worklog', () => ({
  WorklogDialog: ({ request }: { request: { key: string } }) => <p>giờ {request.key}</p>,
}));

// The log chunk fails to load, as it does when the web build changed while the page was open (the old chunk is gone).
// The lazy loader reads `LogDialog` from the module, so the read is what fails: the import promise rejects as it would.
vi.mock('../features/log', () => ({
  get LogDialog(): never {
    throw new Error('chunk 404');
  },
}));

function Harness() {
  const { open, close } = useDialog();
  return (
    <>
      <button type="button" onClick={() => open({ kind: 'doc', key: 'ABC-1', file: 'analysis.md' })}>
        mở doc
      </button>
      <button type="button" onClick={() => open({ kind: 'report' })}>
        mở báo cáo
      </button>
      <button type="button" onClick={close}>
        đóng
      </button>
    </>
  );
}

function renderHost() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DialogProvider>
        <Harness />
        <DialogHost />
      </DialogProvider>
    </QueryClientProvider>,
  );
}

// Agents and skill editor stand in for the real dialogs: the test is about which one is open after a close.
vi.mock('../features/agents', async () => {
  const { useDialog } = await import('./dialog');
  function AgentsDialog() {
    const { open } = useDialog();
    return (
      <div>
        <p>⚙ Agents mở</p>
        <button type="button" onClick={() => open({ kind: 'skill', name: 'reviewer', back: { kind: 'agents' } })}>
          sửa skill
        </button>
      </div>
    );
  }
  return { AgentsDialog };
});
vi.mock('../features/skill-editor', async () => {
  const { useDialogActions } = await import('./dialog');
  function SkillDialog({ request }: { request: { name: string } }) {
    const { close } = useDialogActions();
    return (
      <div>
        <p>✎ Sửa {request.name}</p>
        <button type="button" onClick={close}>
          Huỷ
        </button>
      </div>
    );
  }
  return { SkillDialog };
});

function OpenAgents() {
  const { open } = useDialog();
  return (
    <button type="button" onClick={() => open({ kind: 'agents' })}>
      mở agents
    </button>
  );
}

function OpenSkill() {
  const { open } = useDialog();
  return (
    <button type="button" onClick={() => open({ kind: 'skill', name: 'reviewer' })}>
      mở skill
    </button>
  );
}

function renderWithAgents() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DialogProvider>
        <OpenAgents />
        <DialogHost />
      </DialogProvider>
    </QueryClientProvider>,
  );
}

describe('closing a skill opened from ⚙ Agents', () => {
  afterEach(cleanup);

  it('Huỷ returns to ⚙ Agents', async () => {
    renderWithAgents();
    fireEvent.click(screen.getByText('mở agents'));
    fireEvent.click(await screen.findByText('sửa skill'));
    expect(await screen.findByText('✎ Sửa reviewer')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Huỷ'));
    expect(await screen.findByText('⚙ Agents mở')).toBeInTheDocument();
    expect(screen.queryByText('✎ Sửa reviewer')).not.toBeInTheDocument();
  });

  it('Esc returns to ⚙ Agents too', async () => {
    renderWithAgents();
    fireEvent.click(screen.getByText('mở agents'));
    fireEvent.click(await screen.findByText('sửa skill'));
    await screen.findByText('✎ Sửa reviewer');

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(await screen.findByText('⚙ Agents mở')).toBeInTheDocument();
    expect(screen.queryByText('✎ Sửa reviewer')).not.toBeInTheDocument();
  });

  it('a skill opened without a back request closes to nothing', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DialogProvider>
          <OpenSkill />
          <DialogHost />
        </DialogProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText('mở skill'));
    fireEvent.click(await screen.findByText('Huỷ'));
    await waitFor(() => expect(screen.queryByText('✎ Sửa reviewer')).not.toBeInTheDocument());
    expect(screen.queryByText('⚙ Agents mở')).not.toBeInTheDocument();
  });
});

describe('preloadDialogs', () => {
  it('requests the doc chunk once: a second call returns the same promise', async () => {
    const first = preloadDialogs();
    expect(preloadDialogs()).toBe(first);
    await expect(first).resolves.toBeDefined();
  });
});

describe('DialogHost', () => {
  // Vitest runs without globals, so Testing Library does not clean up between tests by itself.
  afterEach(cleanup);

  it('passes the whole request, task key included, to the dialog', async () => {
    renderHost();
    fireEvent.click(screen.getByText('mở doc'));
    expect(await screen.findByText('tài liệu analysis.md của ABC-1')).toBeTruthy();
  });

  it('a new request replaces the open dialog and aborts the old one', async () => {
    seen.aborted = [];
    renderHost();

    fireEvent.click(screen.getByText('mở doc'));
    expect(await screen.findByText('tài liệu analysis.md của ABC-1')).toBeInTheDocument();

    fireEvent.click(screen.getByText('mở báo cáo'));
    expect(seen.aborted).toEqual(['analysis.md']);
    expect(screen.queryByText('tài liệu analysis.md của ABC-1')).not.toBeInTheDocument();
    expect(await screen.findByText('Báo cáo estimate')).toBeInTheDocument();
  });

  it('closing aborts the open dialog and removes it', () => {
    seen.aborted = [];
    renderHost();

    fireEvent.click(screen.getByText('mở doc'));
    fireEvent.click(screen.getByText('đóng'));

    expect(seen.aborted).toEqual(['analysis.md']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

function OpenLog() {
  const { open } = useDialog();
  return (
    <>
      <button type="button" onClick={() => open({ kind: 'log', key: 'ABC-1' })}>
        mở log
      </button>
      <p>bảng vẫn hiện</p>
    </>
  );
}

describe('a dialog chunk that fails to load', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows a reload prompt in the dialog; the rest of the board stays', async () => {
    // React logs the render error it caught: silenced here, the test expects it.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DialogProvider>
          <OpenLog />
          <DialogHost />
        </DialogProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText('mở log'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Không mở được cửa sổ này — có thể board vừa được cập nhật.');
    expect(screen.getByText('bảng vẫn hiện')).toBeInTheDocument();
  });

  it('the reload button reloads the page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DialogProvider>
          <OpenLog />
          <DialogHost />
        </DialogProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText('mở log'));
    fireEvent.click(await screen.findByRole('button', { name: 'Tải lại trang' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

// The board state the drawer reads its card from: ABC-101 with the given flags, or no card at all.
function renderDrawer(cards: Array<Record<string, unknown>>) {
  const client = new QueryClient();
  const base = loadFixture();
  const abc = base.cards.find((c) => c.key === 'ABC-101');
  if (!abc) throw new Error('fixture has no ABC-101');
  client.setQueryData(STATE_KEY, { ...base, cards: cards.map((flags) => ({ ...abc, ...flags })) });
  return render(
    <QueryClientProvider client={client}>
      <DialogProvider>
        <OpenCard />
        <DialogHost />
      </DialogProvider>
    </QueryClientProvider>,
  );
}

function OpenCard() {
  const { open } = useDialog();
  return (
    <>
      <button type="button" onClick={() => open({ kind: 'card', key: 'ABC-101' })}>
        mở thẻ
      </button>
      <button type="button" onClick={() => open({ kind: 'report' })}>
        mở báo cáo
      </button>
      <button type="button" onClick={() => open({ kind: 'transition', key: 'ABC-101' })}>
        mở chuyển trạng thái
      </button>
    </>
  );
}

const TABS_OF_CARD = { docs: [{ label: 'analysis.md', file: 'analysis.md' }], hasLog: true, worktree: true, hasTour: true };
const PLAIN_CARD = { docs: [], hasLog: false, worktree: false, hasPatch: false };

// The drawer's tabs are plain buttons labelled by the view they open; the selected one has aria-current="page".
const TAB_LABELS = ['Tổng quan', 'Tài liệu', 'Tiến độ', 'Diff', 'Tour', 'Comment', 'Giờ'];
function tabButtons(): HTMLElement[] {
  return screen.queryAllByRole('button').filter((button) => TAB_LABELS.includes(button.textContent ?? ''));
}
// A peer-review card: its patch lives in the runner repo, so it has no worktree.
const PATCH_CARD = { docs: [], hasLog: false, worktree: false, hasPatch: true };
// A review card that also has suggested comments: its Comment tab follows Diff.
const COMMENTS_CARD = { docs: [], hasLog: false, worktree: false, hasPatch: true, hasComments: true };

describe('card drawer', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('shows the tabs the card has: Tổng quan and Giờ, plus Tài liệu, Tiến độ, Diff and Tour when it has them', async () => {
    renderDrawer([TABS_OF_CARD]);
    fireEvent.click(screen.getByText('mở thẻ'));

    await screen.findByRole('button', { name: 'Giờ' });
    expect(tabButtons().map((tab) => tab.textContent)).toEqual(['Tổng quan', 'Tài liệu', 'Tiến độ', 'Diff', 'Tour', 'Giờ']);
    expect(screen.getByRole('button', { name: 'Tổng quan' })).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByText('tổng quan ABC-101')).toBeInTheDocument();
  });

  it('a card without those views shows only Tổng quan and Giờ', async () => {
    renderDrawer([PLAIN_CARD]);
    fireEvent.click(screen.getByText('mở thẻ'));

    await screen.findByRole('button', { name: 'Giờ' });
    expect(tabButtons().map((tab) => tab.textContent)).toEqual(['Tổng quan', 'Giờ']);
  });

  it('a review card with a patch shows Diff without a worktree', async () => {
    renderDrawer([PATCH_CARD]);
    fireEvent.click(screen.getByText('mở thẻ'));

    await screen.findByRole('button', { name: 'Giờ' });
    expect(tabButtons().map((tab) => tab.textContent)).toEqual(['Tổng quan', 'Diff', 'Giờ']);
  });

  it('a review card with suggested comments shows Comment after Diff', async () => {
    renderDrawer([COMMENTS_CARD]);
    fireEvent.click(screen.getByText('mở thẻ'));

    await screen.findByRole('button', { name: 'Giờ' });
    expect(tabButtons().map((tab) => tab.textContent)).toEqual(['Tổng quan', 'Diff', 'Comment', 'Giờ']);
  });

  it('the header shows the card key and title', async () => {
    renderDrawer([PLAIN_CARD]);
    fireEvent.click(screen.getByText('mở thẻ'));

    const dialog = await screen.findByRole('dialog', { name: 'ABC-101 · Màn hình đăng nhập bằng SSO' });
    expect(dialog).toHaveTextContent('ABC-101');
    expect(dialog).toHaveTextContent('Màn hình đăng nhập bằng SSO');
  });

  it('closing the drawer gives focus back to the control that opened it', async () => {
    renderDrawer([PLAIN_CARD]);
    const opener = screen.getByText('mở thẻ');
    opener.focus();
    fireEvent.click(opener);
    await screen.findByText('tổng quan ABC-101');

    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));

    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('switching tabs keeps focus on the selected tab', async () => {
    renderDrawer([PLAIN_CARD]);
    fireEvent.click(screen.getByText('mở thẻ'));
    await screen.findByText('tổng quan ABC-101');

    screen.getByRole('button', { name: 'Giờ' }).focus();
    fireEvent.click(screen.getByRole('button', { name: 'Giờ' }));

    expect(await screen.findByText('giờ ABC-101')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Giờ' })).toHaveFocus());
  });

  it('a card that left the board keeps its key and the tabs that need no card', async () => {
    renderDrawer([]);
    fireEvent.click(screen.getByText('mở thẻ'));

    expect(await screen.findByRole('button', { name: 'Giờ' })).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('ABC-101');
    expect(screen.queryByText('Màn hình đăng nhập bằng SSO')).not.toBeInTheDocument();
  });

  it('clicking a tab shows its view in the drawer and selects that tab', async () => {
    renderDrawer([PLAIN_CARD]);
    fireEvent.click(screen.getByText('mở thẻ'));
    await screen.findByText('tổng quan ABC-101');

    screen.getByRole('button', { name: 'Giờ' }).focus();
    fireEvent.click(screen.getByRole('button', { name: 'Giờ' }));
    expect(await screen.findByText('giờ ABC-101')).toBeInTheDocument();
    expect(screen.queryByText('tổng quan ABC-101')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Giờ' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Tổng quan' })).not.toHaveAttribute('aria-current');
  });

  it('a global dialog stays a centered modal: no tab bar', async () => {
    renderDrawer([PLAIN_CARD]);
    fireEvent.click(screen.getByText('mở báo cáo'));

    expect(await screen.findByText('Báo cáo estimate')).toBeInTheDocument();
    expect(tabButtons()).toEqual([]);
  });

  it('a transition opened from the drawer shows no tab bar: none of the tabs is its view', async () => {
    renderDrawer([PLAIN_CARD]);
    fireEvent.click(screen.getByText('mở chuyển trạng thái'));

    expect(await screen.findByText('Cập nhật trạng thái sub-task · ABC-101')).toBeInTheDocument();
    expect(tabButtons()).toEqual([]);
  });

  it('the wide toggle fills the window and persists to localStorage', async () => {
    renderDrawer([PLAIN_CARD]);
    fireEvent.click(screen.getByText('mở thẻ'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.className).toContain('inset-y-3');
    expect(screen.getByRole('button', { name: 'Mở rộng' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Mở rộng' }));

    expect(dialog.className).toContain('inset-3');
    expect(dialog.className).not.toContain('inset-y-3');
    expect(localStorage.getItem('wm.drawer.wide')).toBe('1');
    expect(screen.getByRole('button', { name: 'Thu nhỏ' })).toHaveAttribute('aria-pressed', 'true');

    cleanup();
    renderDrawer([PLAIN_CARD]);
    fireEvent.click(screen.getByText('mở thẻ'));
    expect(await screen.findByRole('button', { name: 'Thu nhỏ' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('dialog').className).toContain('inset-3');
  });

  it('opening a doc starts its download at once, before the doc dialog mounts', async () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <DialogProvider>
          <Harness />
          <DialogHost />
        </DialogProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'mở doc' }));

    await waitFor(() => expect(client.isFetching({ queryKey: ['doc', 'ABC-1', 'analysis.md'] })).toBe(1));
  });
});
