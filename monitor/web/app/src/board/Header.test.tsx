import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BoardState } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Header } from './Header';
import { JiraBanner } from './JiraBanner';
import { loadFixture, WithDialogs } from './test-utils';

// The report dialog loads /api/report; keep it pending so only the dialog's title is checked here.
vi.mock('../api/client', () => ({ getText: () => new Promise<string>(() => {}) }));

// The header measures itself with a ResizeObserver, which jsdom does not have.
class SilentResizeObserver {
  observe() {}
  disconnect() {}
}

describe('Header and banners', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', SilentResizeObserver);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the sprint, the slot counts and the capacity warning count on the ring', () => {
    render(
      <WithDialogs>
        <Header state={loadFixture()} connected />
      </WithDialogs>,
    );
    expect(screen.getByText(/Sprint 48 \(mock\)/)).toBeInTheDocument();
    expect(screen.getByText('Slot 2/2 · Review 1/1')).toBeInTheDocument();
    expect(screen.getByLabelText('1 cảnh báo capacity')).toBeInTheDocument();
  });

  it('shows the blind review stat once a review has findings to reveal', () => {
    const state: BoardState = { ...loadFixture(), blindReview: { blind: 2, total: 5 } };
    const { unmount } = render(
      <WithDialogs>
        <Header state={state} connected />
      </WithDialogs>,
    );
    expect(screen.getByText('Review mù 2/5')).toBeInTheDocument();
    unmount();

    render(
      <WithDialogs>
        <Header state={{ ...state, blindReview: { blind: 0, total: 0 } }} connected />
      </WithDialogs>,
    );
    expect(screen.queryByText(/Review mù/)).toBeNull();
  });

  it('lists the capacity warnings in the Capacity popover', () => {
    render(
      <WithDialogs>
        <Header state={loadFixture()} connected />
      </WithDialogs>,
    );
    fireEvent.click(screen.getByRole('button', { name: /tuần này/ }));
    expect(screen.getByText('⚠ Còn lại vượt capacity còn lại tuần này')).toBeInTheDocument();
  });

  it('shows the sync time and the unsent count', () => {
    const at = new Date(2026, 11, 1, 9, 5).toISOString();
    const state = { ...loadFixture(), jira: { adapter: 'mcp', error: null, lastSync: at, pending: 2 } };
    render(
      <WithDialogs>
        <Header state={state} connected />
      </WithDialogs>,
    );
    expect(screen.getByText('Đồng bộ 09:05 · 2 chờ gửi')).toBeInTheDocument();
  });

  it('adds the failed count to the sync chip', () => {
    const at = new Date(2026, 11, 1, 9, 5).toISOString();
    const state = { ...loadFixture(), jira: { adapter: 'agent', error: null, lastSync: at, pending: 1, failed: 2 } };
    render(
      <WithDialogs>
        <Header state={state} connected />
      </WithDialogs>,
    );
    expect(screen.getByText('Đồng bộ 09:05 · 1 chờ gửi · 2 lỗi')).toBeInTheDocument();
  });

  it('shows the disconnected chip while the connection is down', () => {
    render(
      <WithDialogs>
        <Header state={loadFixture()} connected={false} />
      </WithDialogs>,
    );
    expect(screen.getByText('Mất kết nối — đang thử lại')).toBeInTheDocument();
  });

  it('shows Đang đồng bộ… and the progress bar while Jira syncs', () => {
    const state = { ...loadFixture(), jira: { adapter: 'mcp', error: null, syncing: true } };
    render(
      <WithDialogs>
        <Header state={state} connected />
      </WithDialogs>,
    );
    expect(screen.getByText('Đang đồng bộ…', { selector: 'span.rounded-lg' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Đang đồng bộ' })).toBeInTheDocument();
  });

  it('shows Chưa đồng bộ Jira when connected with no sync info yet', () => {
    render(
      <WithDialogs>
        <Header state={loadFixture()} connected />
      </WithDialogs>,
    );
    expect(screen.getByText('Chưa đồng bộ Jira')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('shows the report button, which opens the report dialog; agents stay hidden without a runner', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WithDialogs>
          <Header state={loadFixture()} connected />
        </WithDialogs>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('button', { name: /Agents/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Báo cáo/ }));
    expect(await screen.findByText('Báo cáo estimate')).toBeInTheDocument();
  });

  it('publishes the header height as --header-h and removes it on unmount', () => {
    // jsdom has no ResizeObserver and no layout: the callback is run by hand with a fixed height.
    let onResize = () => {};
    class CapturingResizeObserver {
      constructor(callback: () => void) {
        onResize = callback;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', CapturingResizeObserver);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(124);
    const { unmount } = render(
      <WithDialogs>
        <Header state={loadFixture()} connected />
      </WithDialogs>,
    );
    onResize();
    expect(document.documentElement.style.getPropertyValue('--header-h')).toBe('124px');
    unmount();
    expect(document.documentElement.style.getPropertyValue('--header-h')).toBe('');
  });

  it('shows the Jira error in a banner', () => {
    const state = { ...loadFixture(), jira: { adapter: 'rest', error: 'Hết hạn token' } };
    render(<JiraBanner state={state} />);
    expect(screen.getByText('Không tải được Jira (rest): Hết hạn token')).toBeInTheDocument();
  });

  it('renders nothing for the Jira banner when there is no error', () => {
    const { container } = render(<JiraBanner state={loadFixture()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the unscoped harness warning in a popover that the runner button opens', () => {
    const runner = {
      enabled: true,
      repo: '/repo',
      harness: 'opencode',
      reviewHarness: 'claude',
      harnesses: ['opencode', 'claude'],
      harnessInfo: { opencode: { scoped: false, summary: null }, claude: { scoped: true, summary: null } },
      actions: [],
      agents: [],
      running: [],
    };
    render(
      <WithDialogs>
        <Header state={{ ...loadFixture(), runner } as BoardState} connected />
      </WithDialogs>,
    );
    fireEvent.click(screen.getByRole('button', { name: '▶ opencode ⚠️ · claude' }));
    expect(screen.getByText('▶ Runner — harness theo skill')).toBeInTheDocument();
    expect(screen.getByText('mặc định: opencode ⚠️')).toBeInTheDocument();
    expect(screen.getByText('review: claude')).toBeInTheDocument();
    expect(screen.getByText(/opencode: quyền do harness tự quyết/)).toBeInTheDocument();
  });

  it('shows the harness of each enabled skill, in first-seen order, and skips disabled skills', () => {
    const runner = {
      enabled: true,
      repo: '/repo',
      harness: 'claude',
      reviewHarness: 'claude',
      harnesses: ['claude', 'opencode', 'codex'],
      harnessInfo: {
        claude: { scoped: true, summary: null },
        opencode: { scoped: false, summary: null },
        codex: { scoped: false, summary: null },
      },
      actions: [],
      agents: [
        { name: 'a', actions: [], review: false, harness: 'claude' },
        { name: 'b', actions: [], review: false, harness: 'opencode' },
        { name: 'c', actions: [], review: true, harness: 'codex', enabled: false },
      ],
      running: [],
    };
    render(
      <WithDialogs>
        <Header state={{ ...loadFixture(), runner } as BoardState} connected />
      </WithDialogs>,
    );
    fireEvent.click(screen.getByRole('button', { name: '▶ claude · opencode ⚠️' }));
    expect(screen.getByText('a: claude')).toBeInTheDocument();
    expect(screen.getByText('b: opencode ⚠️')).toBeInTheDocument();
    expect(screen.queryByText(/codex/)).toBeNull();
  });

  it('does not mark the env default harness when no enabled skill uses it', () => {
    const runner = {
      enabled: true,
      repo: '/repo',
      harness: 'opencode',
      reviewHarness: 'opencode',
      harnesses: ['opencode', 'claude'],
      harnessInfo: { opencode: { scoped: false, summary: null }, claude: { scoped: true, summary: null } },
      actions: [],
      agents: [{ name: 'a', actions: [], review: false, harness: 'claude' }],
      running: [],
    };
    render(
      <WithDialogs>
        <Header state={{ ...loadFixture(), runner } as BoardState} connected />
      </WithDialogs>,
    );
    expect(screen.getByRole('button', { name: '▶ claude' })).toBeInTheDocument();
    expect(screen.queryByText(/quyền do harness tự quyết/)).toBeNull();
  });
});
