import { useDraggable, useDroppable } from '@dnd-kit/core';
import type { ReactNode } from 'react';

// The only place that talks to @dnd-kit besides Board (its sensors and context). Ids are prefixed so a card key
// and a column name can never collide.
const cardId = (key: string) => `card:${key}`;

// Wraps one card: it can be dragged to a column. Only the pointer listeners are used (no keyboard drag, no role),
// so the buttons inside the card keep their own roles.
export function DraggableCard({ cardKey, children }: { cardKey: string; children: ReactNode }) {
  const { setNodeRef, listeners, transform, isDragging } = useDraggable({ id: cardId(cardKey), data: { key: cardKey } });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      data-dragging={isDragging || undefined}
      className={isDragging ? 'relative z-10 opacity-80' : undefined}
      style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined}
    >
      {children}
    </div>
  );
}

// A column accepts drops. `isOver` drives the dashed outline the old board drew (.col.drop).
export function useDropColumn(col: string) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${col}`, data: { col } });
  return { setNodeRef, isOver };
}
