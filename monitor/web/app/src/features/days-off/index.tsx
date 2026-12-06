import type { Capacity, DaysOffBody } from '@work-monitor/shared';
import { useState } from 'react';
import { ApiError, postJson } from '../../api/client';

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6'];

// Ngày nghỉ: the Mon–Fri checkboxes of the capacity week (old board: renderCapacity, data-act="day-off").
// The boxes show the choice at once; a refused save puts them back to what the server has.
export function DaysOff({ cap }: { cap: Capacity }) {
  const serverKey = `${cap.week}|${cap.daysOff.join(',')}`;
  // Keyed to the server state it was made on: a new state (SSE) makes it stale, so it stops applying by itself.
  const [optimistic, setOptimistic] = useState<{ serverKey: string; days: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const days = optimistic && optimistic.serverKey === serverKey ? optimistic.days : cap.daysOff;
  const [y = 0, m = 1, d = 1] = cap.week.split('-').map(Number);
  const week = WEEKDAYS.map((wd, i) => {
    const day = new Date(Date.UTC(y, m - 1, d + i));
    const iso = day.toISOString().slice(0, 10);
    const dm = `${String(day.getUTCDate()).padStart(2, '0')}/${String(day.getUTCMonth() + 1).padStart(2, '0')}`;
    return { label: `${wd} ${dm}`, iso };
  });

  async function save(next: string[]) {
    setOptimistic({ serverKey, days: next });
    setError(null);
    try {
      await postJson('/api/days-off', { days: next } satisfies DaysOffBody);
    } catch (err) {
      setOptimistic(null);
      setError(err instanceof ApiError ? err.reason : 'Không lưu được ngày nghỉ');
    }
  }

  function toggle(iso: string) {
    const next = days.includes(iso) ? days.filter((x) => x !== iso) : [...days, iso];
    void save(week.map((w) => w.iso).filter((x) => next.includes(x)));
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-muted">Ngày nghỉ</span>
      {week.map(({ label, iso }) => (
        <label
          key={iso}
          title="Ngày nghỉ"
          className="cursor-pointer rounded-lg bg-bg px-2.5 py-1 text-xs font-semibold has-[:checked]:bg-you has-[:checked]:text-you-line has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
        >
          <input
            type="checkbox"
            className="sr-only"
            data-act="day-off"
            value={iso}
            checked={days.includes(iso)}
            onChange={() => toggle(iso)}
          />
          {label}
        </label>
      ))}
      {error && (
        <span role="alert" className="font-semibold text-danger">
          {error}
        </span>
      )}
    </span>
  );
}
