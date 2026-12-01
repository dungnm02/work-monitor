import type { Card } from '@work-monitor/shared';

type Time = NonNullable<Card['time']>;

// The old board's chip colours: light tints in both themes, the danger tint darkens in dark mode.
const LEVEL: Record<string, string> = {
  warn: 'bg-[#FEF3C7] text-[#92400E]',
  danger: 'bg-[#FEE2E2] text-[#991B1B] dark:bg-[#450A0A] dark:text-[#FECACA]',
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
