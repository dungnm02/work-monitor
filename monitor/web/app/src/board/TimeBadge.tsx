import type { Card } from '@work-monitor/shared';
import { CHIP, TINT_DANGER } from '../app/ui';

type Time = NonNullable<Card['time']>;

// Time chip colours: warn uses the "you" tint, danger a red tint that darkens in dark mode.
const LEVEL: Record<string, string> = {
  warn: 'bg-you text-you-line',
  danger: TINT_DANGER,
};

// Time chip on a card: the badge label, with the flags as its tooltip.
export function TimeBadge({ time }: { time: Time }) {
  const title = time.flags.map((f) => f.text).join('\n');
  // A failed Jira write is listed in full in the banner; the chip only says it happened.
  const jiraFailed = time.flags[0]?.id.startsWith('jira-failed:') === true;
  const label = jiraFailed ? [time.text, '⚠ Ghi Jira lỗi'].filter(Boolean).join(' · ') : time.label;
  return (
    // The label wraps instead of truncating: a cut "quá hạn" hides the one word that says why the chip is red.
    <span className={`${CHIP} max-w-full whitespace-normal !h-auto py-0.5 text-left ${LEVEL[time.level] ?? 'bg-chip'}`} title={title}>
      {label}
    </span>
  );
}
