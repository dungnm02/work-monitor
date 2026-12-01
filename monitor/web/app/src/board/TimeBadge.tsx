import type { Card } from '@work-monitor/shared';

type Time = NonNullable<Card['time']>;

const LEVEL: Record<string, string> = {
  warn: 'bg-you text-text',
  danger: 'bg-danger text-on-accent',
};

// Time chip on a card: the badge label, with the flags as its tooltip.
export function TimeBadge({ time }: { time: Time }) {
  const title = time.flags.map((f) => f.text).join('\n');
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${LEVEL[time.level] ?? 'bg-chip'}`} title={title}>
      {time.label}
    </span>
  );
}
