import type { Card } from '@work-monitor/shared';
import { CHIP } from '../app/ui';

type Time = NonNullable<Card['time']>;

// Time chip colours: warn uses the "you" tint, danger a red tint that darkens in dark mode.
const LEVEL: Record<string, string> = {
  warn: 'bg-you text-you-line',
  danger: 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]',
};

// Time chip on a card: the badge label, with the flags as its tooltip.
export function TimeBadge({ time }: { time: Time }) {
  const title = time.flags.map((f) => f.text).join('\n');
  return (
    // The label wraps instead of truncating: a cut "quá hạn" hides the one word that says why the chip is red.
    <span className={`${CHIP} max-w-full whitespace-normal !h-auto py-0.5 text-left ${LEVEL[time.level] ?? 'bg-chip'}`} title={title}>
      {time.label}
    </span>
  );
}
