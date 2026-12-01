import type { BoardState, Card } from '@work-monitor/shared';
import { useMemo, useRef } from 'react';
import { Column } from './Column';

// Cards keep their object identity while their content is unchanged, so memoised cards skip re-rendering.
function useStableCards(cards: Card[]): Card[] {
  const previous = useRef(new Map<string, { json: string; card: Card }>());
  return useMemo(() => {
    const next = new Map<string, { json: string; card: Card }>();
    const stable = cards.map((card) => {
      const json = JSON.stringify(card);
      const before = previous.current.get(card.key);
      const kept = before && before.json === json ? before.card : card;
      next.set(card.key, { json, card: kept });
      return kept;
    });
    previous.current = next;
    return stable;
  }, [cards]);
}

export function Board({ state }: { state: BoardState }) {
  const cards = useStableCards(state.cards);
  return (
    <main className="grid grid-cols-[repeat(6,minmax(200px,1fr))] gap-4 overflow-x-auto px-6 py-4">
      {state.columns.map((col) => (
        <Column key={col} col={col} cards={cards.filter((c) => c.column === col)} />
      ))}
    </main>
  );
}
