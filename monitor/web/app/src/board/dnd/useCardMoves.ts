import type { DragEndEvent } from '@dnd-kit/core';
import type { Card, MoveBody } from '@work-monitor/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiError, postJson } from '../../api/client';
import { useToast } from '../../app/toast';

export type CardMove = (key: string, column: string) => Promise<void>;
// The board provides its move to the cards, so a card's ⋯ menu can move it without a drag. Outside the board: null.
const CardMoveContext = createContext<CardMove | null>(null);
export const CardMoveProvider = CardMoveContext.Provider;

export function useCardMove(): CardMove | null {
  return useContext(CardMoveContext);
}

// A move the user made that the server state does not show yet. `settled` = the server accepted it.
interface Override {
  column: string;
  settled: boolean;
}
type Overrides = Record<string, Override>;

function without(map: Overrides, key: string): Overrides {
  return Object.fromEntries(Object.entries(map).filter(([k]) => k !== key));
}

// Drag & drop of cards between columns (old board: the dragstart / drop handlers and bumpCount).
// The move is shown at once; a refused move puts the card back and the server reason is toasted.
export function useCardMoves(cards: Card[]) {
  const [overrides, setOverrides] = useState<Overrides>({});
  const toast = useToast();

  // A confirmed move is dropped once a newer server state arrives (SSE): the state then carries the change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `cards` is the trigger (a new server state), not an input
  useEffect(() => {
    setOverrides((prev) => {
      const settled = Object.keys(prev).filter((k) => prev[k]?.settled);
      return settled.length ? settled.reduce((acc, k) => without(acc, k), prev) : prev;
    });
  }, [cards]);

  const move = useCallback(
    async (key: string, column: string) => {
      setOverrides((prev) => ({ ...prev, [key]: { column, settled: false } }));
      try {
        await postJson('/api/move', { key, column } satisfies MoveBody);
        setOverrides((prev) => (prev[key]?.column === column ? { ...prev, [key]: { column, settled: true } } : prev));
      } catch (err) {
        // Only this move's override is dropped: a newer move of the same card keeps its own.
        setOverrides((prev) => (prev[key]?.column === column ? without(prev, key) : prev));
        toast(err instanceof ApiError ? err.reason : 'Không chuyển được thẻ');
      }
    },
    [toast],
  );

  const shown = useMemo(
    () =>
      cards.map((card) => {
        const o = overrides[card.key];
        return o && o.column !== card.column ? { ...card, column: o.column } : card;
      }),
    [cards, overrides],
  );

  const onDragEnd = useCallback(
    (event: DragEndEvent) => {
      const key = event.active.data.current?.key;
      const target = event.over?.data.current?.col;
      if (typeof key !== 'string' || typeof target !== 'string') return;
      const card = shown.find((c) => c.key === key);
      if (!card || card.column === target) return;
      void move(key, target);
    },
    [shown, move],
  );

  return { cards: shown, move, onDragEnd };
}
