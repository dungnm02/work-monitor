import type { DragEndEvent } from '@dnd-kit/core';
import { act, cleanup, renderHook, screen } from '@testing-library/react';
import type { Card } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, postJson } from '../../api/client';
import { ToastProvider } from '../../app/toast';
import { loadFixture } from '../test-utils';
import { useCardMoves } from './useCardMoves';

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  postJson: vi.fn(),
}));

const postMock = vi.mocked(postJson);

function fixtureCards(): Card[] {
  return loadFixture().cards;
}

const columnOf = (cards: Card[], key: string) => cards.find((c) => c.key === key)?.column;

// A dnd-kit drag-end event, reduced to the fields the hook reads.
function dragEnd(key: string, col: string | null): DragEndEvent {
  return {
    active: { id: `card:${key}`, data: { current: { key } } },
    over: col === null ? null : { id: col, data: { current: { col } } },
  } as unknown as DragEndEvent;
}

describe('useCardMoves', () => {
  beforeEach(() => {
    postMock.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows the card in the target column at once and posts the old board body', () => {
    postMock.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useCardMoves(fixtureCards()), { wrapper: ToastProvider });
    expect(columnOf(result.current.cards, 'ABC-101')).toBe('doing');
    act(() => {
      void result.current.move('ABC-101', 'others');
    });
    expect(columnOf(result.current.cards, 'ABC-101')).toBe('others');
    expect(postMock).toHaveBeenCalledWith('/api/move', { key: 'ABC-101', column: 'others' });
  });

  it('a refused move puts the card back and toasts the server reason', async () => {
    postMock.mockRejectedValue(new ApiError(409, 'Đã đủ 2 slot. Xong hoặc chuyển 1 việc sang "Chờ người khác" trước.'));
    const { result } = renderHook(() => useCardMoves(fixtureCards()), { wrapper: ToastProvider });
    await act(async () => {
      await result.current.move('ABC-101', 'todo');
    });
    expect(columnOf(result.current.cards, 'ABC-101')).toBe('doing');
    expect(await screen.findByRole('alert')).toHaveTextContent('Đã đủ 2 slot. Xong hoặc chuyển 1 việc sang "Chờ người khác" trước.');
  });

  it('an SSE update during the move keeps the card once, in the target column', () => {
    postMock.mockReturnValue(new Promise(() => {}));
    const { result, rerender } = renderHook(({ cards }) => useCardMoves(cards), {
      initialProps: { cards: fixtureCards() },
      wrapper: ToastProvider,
    });
    act(() => {
      void result.current.move('ABC-101', 'others');
    });
    rerender({ cards: fixtureCards() }); // the stream sends the state as it was before the move
    const shown = result.current.cards.filter((c) => c.key === 'ABC-101');
    expect(shown).toHaveLength(1);
    expect(shown[0]?.column).toBe('others');
  });

  it('a confirmed move stays in the target column until a newer server state arrives', async () => {
    postMock.mockResolvedValue({ ok: true });
    const { result, rerender } = renderHook(({ cards }) => useCardMoves(cards), {
      initialProps: { cards: fixtureCards() },
      wrapper: ToastProvider,
    });
    await act(async () => {
      await result.current.move('ABC-101', 'others');
    });
    expect(columnOf(result.current.cards, 'ABC-101')).toBe('others');
    const moved = fixtureCards().map((c) => (c.key === 'ABC-101' ? { ...c, column: 'others' } : c));
    rerender({ cards: moved });
    expect(columnOf(result.current.cards, 'ABC-101')).toBe('others');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a drop on another column posts the move; a drop on its own column posts nothing', () => {
    postMock.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useCardMoves(fixtureCards()), { wrapper: ToastProvider });
    act(() => result.current.onDragEnd(dragEnd('ABC-101', 'others')));
    expect(postMock).toHaveBeenLastCalledWith('/api/move', { key: 'ABC-101', column: 'others' });
    // The card now sits in 'others' (shown at once): a drop there again, or outside any column, posts nothing.
    act(() => result.current.onDragEnd(dragEnd('ABC-101', 'others')));
    act(() => result.current.onDragEnd(dragEnd('ABC-101', null)));
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it('the error toast clears by itself after 5 s', async () => {
    postMock.mockRejectedValue(new ApiError(409, 'Không được'));
    const { result } = renderHook(() => useCardMoves(fixtureCards()), { wrapper: ToastProvider });
    vi.useFakeTimers();
    await act(async () => {
      await result.current.move('ABC-101', 'todo');
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Không được');
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
