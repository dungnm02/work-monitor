import { type CollisionDetection, DndContext, PointerSensor, pointerWithin, rectIntersection, useSensor, useSensors } from '@dnd-kit/core';
import type { BoardState, Card } from '@work-monitor/shared';
import { useMemo, useRef, useState } from 'react';
import { Column } from './Column';
import { CardMoveProvider, useCardMoves } from './dnd/useCardMoves';

const DONE_KEY = 'wm.doneOpen';

// Remembers whether the Xong column is expanded; storage may be blocked, then it simply is not remembered.
function readDoneOpen(): boolean {
  try {
    return localStorage.getItem(DONE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveDoneOpen(open: boolean): void {
  try {
    localStorage.setItem(DONE_KEY, open ? '1' : '0');
  } catch {
    // Not remembered: the column folds again on the next load.
  }
}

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

// Risk queue (docs/13 §5.4 R8): cards with a risk come first, the most red hunks first; the rest keep their order.
function riskFirst(a: Card, b: Card): number {
  if (!a.risk || !b.risk) return Number(!!b.risk) - Number(!!a.risk);
  return b.risk.red - a.risk.red || b.risk.hunks - a.risk.hunks;
}

// A folded column is only 56 px wide: drop on what the pointer is over, not on the card's rectangle, or the rail loses.
const collide: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : rectIntersection(args);
};

export function Board({ state }: { state: BoardState }) {
  const { cards, move, onDragEnd } = useCardMoves(useStableCards(state.cards));
  // A 5 px pull starts a drag, so a plain click on a button in the card still works.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const [doneOpen, setDoneOpenState] = useState(readDoneOpen);
  const setDoneOpen = (open: boolean) => {
    setDoneOpenState(open);
    saveDoneOpen(open);
  };
  // An empty column folds to a rail; so does Xong unless it is expanded.
  const columns = state.columns.map((col) => {
    const colCards = cards.filter((c) => c.column === col).sort(riskFirst);
    const rail = col === 'done' ? !doneOpen : colCards.length === 0;
    return { col, colCards, rail };
  });
  // 180px keeps four open columns plus two rails next to the 264px "Cần bạn" tray inside a 1280px window.
  const template = columns.map((c) => (c.rail ? '56px' : 'minmax(180px, 1fr)')).join(' ');
  return (
    <CardMoveProvider value={move}>
      {/* No auto-scroll: a wide card dragged right overflows <main>, which then scrolled and slid the next rail under the pointer.
          The board fits the window and any point of a column takes the drop, so there is nothing to scroll to. */}
      <DndContext sensors={sensors} collisionDetection={collide} autoScroll={false} onDragEnd={onDragEnd}>
        <main className="grid gap-4 overflow-x-auto px-5 py-4" style={{ gridTemplateColumns: template }}>
          {columns.map(({ col, colCards, rail }) => (
            <Column
              key={col}
              col={col}
              cards={colCards}
              rail={rail}
              done={col === 'done' ? { open: doneOpen, setOpen: setDoneOpen } : undefined}
            />
          ))}
        </main>
      </DndContext>
    </CardMoveProvider>
  );
}
