// Shown until the first board state arrives: three column placeholders with a few cards each, in the board's shape.
const COLUMNS = [
  { id: 'col-1', cards: ['card-1', 'card-2', 'card-3'] },
  { id: 'col-2', cards: ['card-4', 'card-5'] },
  { id: 'col-3', cards: ['card-6', 'card-7', 'card-8'] },
];

export function Skeleton() {
  return (
    <div
      aria-busy="true"
      className="grid gap-4 px-5 py-4"
      style={{ gridTemplateColumns: `repeat(${COLUMNS.length}, minmax(0, 1fr))` }}
    >
      <span className="sr-only">Đang tải…</span>
      {COLUMNS.map((col) => (
        <div key={col.id} className="flex min-h-[60vh] flex-col gap-3 rounded-2xl bg-panel/60 px-1 py-3" aria-hidden="true">
          <div className="h-5 w-24 animate-pulse rounded-lg bg-chip" />
          {col.cards.map((card) => (
            <div key={card} className="h-20 animate-pulse rounded-2xl bg-chip" />
          ))}
        </div>
      ))}
    </div>
  );
}
