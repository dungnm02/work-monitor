import type { Card } from '@work-monitor/shared';
import { BTN_GHOST, PILL } from '../app/ui';
import { Card as CardView } from './Card';
import { COLS } from './columns';
import { DraggableCard, useDropColumn } from './dnd';

// `done` is the column the board can fold away: `done.open` says whether it is expanded.
export function Column({
  col,
  cards,
  rail,
  done,
}: {
  col: string;
  cards: Card[];
  rail: boolean;
  done?: { open: boolean; setOpen: (open: boolean) => void };
}) {
  const meta = COLS[col] ?? { name: col, hint: '', pill: 'bg-chip text-text' };
  const { setNodeRef, isOver } = useDropColumn(col);
  const outline = isOver ? 'outline-2 outline-dashed outline-offset-4 outline-accent' : '';

  // A folded column: a 56 px rail with the name written down the side. It stays a drop target.
  if (rail) {
    return (
      <section
        ref={setNodeRef}
        data-col={col}
        title={meta.hint}
        className={`flex min-h-[60vh] flex-col items-center gap-3 rounded-2xl bg-panel/60 pb-3 pt-2 ${outline}`}
      >
        <h2 className="text-[13px] font-bold [writing-mode:vertical-rl]">{meta.name}</h2>
        <span className="text-xs font-semibold text-muted">{cards.length}</span>
        {done && (
          <button
            type="button"
            aria-label={`Mở cột ${meta.name}`}
            className={`${BTN_GHOST} px-1.5 text-xs`}
            onClick={() => done.setOpen(true)}
          >
            ⟩
          </button>
        )}
      </section>
    );
  }

  return (
    <section ref={setNodeRef} data-col={col} className={`flex min-h-[60vh] flex-col rounded-2xl ${outline}`}>
      <div className="flex min-h-9 items-center gap-2 px-1">
        <h2>
          <span className={`${PILL} ${meta.pill}`}>{meta.name}</span>
        </h2>
        <span className="ml-auto text-xs font-semibold text-muted">{cards.length}</span>
        {done?.open && (
          <button type="button" className={`${BTN_GHOST} px-2`} onClick={() => done.setOpen(false)}>
            Thu gọn
          </button>
        )}
      </div>
      <div className="px-1 pt-1 text-xs text-muted">{meta.hint}</div>
      <div className="flex flex-1 flex-col gap-3 py-2">
        {cards.map((card) => (
          <DraggableCard key={card.key} cardKey={card.key}>
            <CardView card={card} />
          </DraggableCard>
        ))}
      </div>
    </section>
  );
}
