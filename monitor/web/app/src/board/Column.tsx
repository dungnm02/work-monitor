import type { Card } from '@work-monitor/shared';
import { Card as CardView } from './Card';
import { COLS } from './columns';

export function Column({ col, cards }: { col: string; cards: Card[] }) {
  const meta = COLS[col] ?? { name: col, hint: '', dot: 'bg-muted' };
  return (
    <section data-col={col} className="flex min-h-[60vh] flex-col">
      <h2 className="flex items-center gap-2 px-1 text-[13px] font-semibold">
        <span className={`h-2 w-2 flex-none rounded-full ${meta.dot}`} aria-hidden="true" />
        <span>{meta.name}</span>
        <span className="ml-auto font-medium text-muted">{cards.length}</span>
      </h2>
      <div className="px-1 pb-2 text-xs text-muted">{meta.hint}</div>
      <div className="flex flex-1 flex-col gap-2 py-2">
        {cards.map((card) => (
          <CardView key={card.key} card={card} />
        ))}
      </div>
    </section>
  );
}
