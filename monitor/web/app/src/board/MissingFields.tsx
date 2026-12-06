import { CHIP } from '../app/ui';
import { safeHttpUrl } from './format';

// The card.missing shape of GET /api/state (docs/13 §3). Typed here as well as in the shared schema, so a board
// build without the field (always possible while clients and server run different versions) still renders.
export interface MissingItem {
  field: string;
  level: 'warn' | 'block';
  reason: string;
}

export interface MissingEntry {
  issue: string;
  label: string;
  url?: string | null;
  items: MissingItem[];
}

export const missingOf = (card: object): MissingEntry[] => {
  const value = (card as { missing?: unknown }).missing;
  return Array.isArray(value) ? (value as MissingEntry[]) : [];
};

const itemsOf = (missing: MissingEntry[]) => missing.flatMap((entry) => entry.items);

export const missingCount = (missing: MissingEntry[]): number => itemsOf(missing).length;

// The accessible name of the chip: which sub-task misses which fields (the visible chip only carries the count).
export function missingLabel(missing: MissingEntry[]): string {
  return missing
    .filter((entry) => entry.items.length > 0)
    .map((entry) => `${entry.label} (${entry.issue}): ${entry.items.map((item) => item.reason).join(', ')}`)
    .join(' · ');
}

// "reason — issue on Jira" for every block item; null when a run may start.
export function blockingReason(missing: MissingEntry[]): string | null {
  const parts = missing.flatMap((entry) =>
    entry.items.filter((item) => item.level === 'block').map((item) => `${item.reason} — điền vào ${entry.issue} trên Jira`),
  );
  return parts.length ? parts.join(' · ') : null;
}

// A due sub-task misses a required field, from the board build (docs/13 §3). Icon and text, never colour alone.
export function MissingChip({ missing }: { missing: MissingEntry[] }) {
  const count = missingCount(missing);
  if (!count) return null;
  const block = itemsOf(missing).some((item) => item.level === 'block');
  return (
    <span className={`${CHIP} bg-chip ${block ? 'text-danger' : 'text-warn'}`} aria-label={missingLabel(missing)}>
      {`${block ? '⛔' : '⚠'} Thiếu: ${count} mục`}
    </span>
  );
}

// The drawer's overview: each due sub-task, its missing fields and a link to the sub-task on Jira.
export function MissingList({ missing }: { missing: MissingEntry[] }) {
  const entries = missing.filter((entry) => entry.items.length > 0);
  if (!entries.length) return null;
  return (
    <section aria-labelledby="missing-description" className="rounded-xl bg-bg p-3 text-xs">
      <h3 id="missing-description" className="mb-2 text-sm font-semibold">
        Thiếu trong description
      </h3>
      <ul className="flex flex-col gap-2">
        {entries.map((entry) => {
          const url = safeHttpUrl(entry.url);
          return (
            <li key={entry.issue}>
              <div className="font-semibold">
                {entry.label} <span className="font-normal text-muted">({entry.issue})</span>
              </div>
              <ul className="list-disc pl-5">
                {entry.items.map((item, i) => (
                  <li key={`${item.field}:${i}`} className={item.level === 'block' ? 'text-danger' : 'text-warn'}>
                    {item.reason}
                  </li>
                ))}
              </ul>
              {url && (
                <a href={url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                  Mở trên Jira
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
