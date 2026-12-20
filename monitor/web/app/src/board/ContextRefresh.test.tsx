import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BoardState } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STATE_KEY } from '../api/useBoardState';
import { loadFixture, WithDialogs } from './test-utils';

const postJson = vi.fn();
vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, postJson: (...args: unknown[]) => postJson(...args) };
});

const { ContextRefresh, ContextStatus } = await import('./ContextRefresh');

type CardData = BoardState['cards'][number];

function abc101(patch: Partial<CardData> = {}): CardData {
  const card = loadFixture().cards.find((c) => c.key === 'ABC-101');
  if (!card) throw new Error('fixture has no ABC-101');
  return { ...card, ...patch };
}

function stateWith(context: boolean | undefined): BoardState {
  const state = loadFixture();
  return { ...state, jira: { ...state.jira, context } } as BoardState;
}

function renderWith(card: CardData, state: BoardState | undefined, ui: 'button' | 'status' = 'button') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (state) client.setQueryData(STATE_KEY, state);
  const el = ui === 'button' ? <ContextRefresh card={card} /> : <ContextStatus card={card} />;
  return render(
    <QueryClientProvider client={client}>
      <WithDialogs>{el}</WithDialogs>
    </QueryClientProvider>,
  );
}

describe('ContextRefresh', () => {
  beforeEach(() => {
    postJson.mockReset();
    postJson.mockResolvedValue({ ok: true, queued: true });
  });
  afterEach(cleanup);

  it('shows ↻ Tài liệu when the adapter can fetch context', () => {
    renderWith(abc101(), stateWith(true));
    expect(screen.getByRole('button', { name: '↻ Tài liệu' })).toHaveAttribute('title', 'Lấy lại mô tả, comment và trang Confluence');
  });

  it('shows nothing when the adapter has no context (or the state has not come yet)', () => {
    const { unmount } = renderWith(abc101(), stateWith(false));
    expect(screen.queryByRole('button', { name: '↻ Tài liệu' })).toBeNull();
    unmount();
    renderWith(abc101(), undefined);
    expect(screen.queryByRole('button', { name: '↻ Tài liệu' })).toBeNull();
  });

  it('posts the key to /api/context/refresh', async () => {
    renderWith(abc101(), stateWith(true));
    fireEvent.click(screen.getByRole('button', { name: '↻ Tài liệu' }));
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledWith('/api/context/refresh', { key: 'ABC-101' }));
  });

  it('is disabled while the card is fetching', () => {
    renderWith(abc101({ context: { status: 'fetching' } }), stateWith(true));
    expect(screen.getByRole('button', { name: '↻ Tài liệu' })).toBeDisabled();
  });

  it('status: ⏳ while fetching', () => {
    renderWith(abc101({ context: { status: 'fetching' } }), stateWith(true), 'status');
    expect(screen.getByText('⏳ Đang lấy tài liệu')).toBeInTheDocument();
  });

  it('status: ⚠ with the error and the age of the kept copy', () => {
    const fetchedAt = new Date(Date.now() - 3 * 3600_000).toISOString();
    renderWith(abc101({ context: { status: 'error', error: 'script hết giờ', fetchedAt } }), stateWith(true), 'status');
    expect(screen.getByText('⚠ Không lấy được tài liệu: script hết giờ (đang dùng bản 3 giờ trước)')).toBeInTheDocument();
  });

  it('status: ⚠ without a kept copy has no age', () => {
    renderWith(abc101({ context: { status: 'error', error: 'lỗi' } }), stateWith(true), 'status');
    expect(screen.getByText('⚠ Không lấy được tài liệu: lỗi')).toBeInTheDocument();
  });

  it('status: nothing when the card has no context state', () => {
    const { container } = renderWith(abc101({ context: undefined }), stateWith(true), 'status');
    expect(container).toBeEmptyDOMElement();
  });

  it('status: shows "vừa lấy" for a freshly fetched context', () => {
    const fetchedAt = new Date(Date.now() - 10_000).toISOString();
    renderWith(abc101({ context: { status: 'ok', fetchedAt } }), stateWith(true), 'status');
    const line = screen.getByText('Tài liệu vừa lấy');
    expect(line).toHaveClass('text-muted');
  });

  it('status: shows the fetched age for an ok context under 24h old', () => {
    const fetchedAt = new Date(Date.now() - 3 * 3600_000).toISOString();
    renderWith(abc101({ context: { status: 'ok', fetchedAt } }), stateWith(true), 'status');
    const line = screen.getByText('Tài liệu lấy 3 giờ trước');
    expect(line).toHaveClass('text-muted');
  });

  it('status: warns when the cached context is older than 24h', () => {
    const fetchedAt = new Date(Date.now() - 26 * 3600_000).toISOString();
    renderWith(abc101({ context: { status: 'ok', fetchedAt } }), stateWith(true), 'status');
    const line = screen.getByText('⚠ Tài liệu đã cũ: lấy 1 ngày trước — bấm ↻ để làm mới');
    expect(line).toHaveClass('text-warn');
  });

  it('status: nothing for an ok context without fetchedAt', () => {
    const { container } = renderWith(abc101({ context: { status: 'ok' } }), stateWith(true), 'status');
    expect(container).toBeEmptyDOMElement();
  });
});
