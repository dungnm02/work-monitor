import type { Missing } from '@work-monitor/shared';
import { CHIP } from '../app/ui';
import { safeHttpUrl } from './format';

// The card.missing shape of GET /api/state (docs/13 §3); a board build without the field still renders.
export const missingOf = (card: object): Missing[] => {
  const value = (card as { missing?: unknown }).missing;
  return Array.isArray(value) ? (value as Missing[]) : [];
};

const itemsOf = (missing: Missing[]) => missing.flatMap((entry) => entry.items);

export const missingCount = (missing: Missing[]): number => itemsOf(missing).length;

// The accessible name of the chip: which sub-task misses which fields (the visible chip only carries the count).
export function missingLabel(missing: Missing[]): string {
  return missing
    .filter((entry) => entry.items.length > 0)
    .map((entry) => `${entry.label} (${entry.issue}): ${entry.items.map((item) => item.reason).join(', ')}`)
    .join(' · ');
}

// "reason — issue on Jira" for every block item; null when a run may start.
export function blockingReason(missing: Missing[]): string | null {
  const parts = missing.flatMap((entry) =>
    entry.items.filter((item) => item.level === 'block').map((item) => `${item.reason} — điền vào ${entry.issue} trên Jira`),
  );
  return parts.length ? parts.join(' · ') : null;
}

// A due sub-task misses a required field, from the board build (docs/13 §3). Icon and text, never colour alone.
export function MissingChip({ missing }: { missing: Missing[] }) {
  const count = missingCount(missing);
  if (!count) return null;
  const block = itemsOf(missing).some((item) => item.level === 'block');
  return (
    <span role="img" className={`${CHIP} bg-chip ${block ? 'text-danger' : 'text-warn'}`} aria-label={missingLabel(missing)}>
      {`${block ? '⛔' : '⚠'} Thiếu: ${count} mục`}
    </span>
  );
}

// The drawer's overview: each due sub-task, its missing fields and a link to the sub-task on Jira.
export function MissingList({ missing }: { missing: Missing[] }) {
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
                {entry.items.map((item) => (
                  <li key={`${item.field}:${item.reason}`} className={item.level === 'block' ? 'text-danger' : 'text-warn'}>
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
