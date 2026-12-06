import { shouldPrompt, stepEnded } from '@work-monitor/shared';

export { shouldPrompt, stepEnded };

// Hours as the old board shows them: '—' for no value, at most two decimals.
export function fmtH(h: number | null | undefined): string {
  return h == null ? '—' : `${+(+h).toFixed(2)}h`;
}

const TARGET_MARK: Record<string, string> = { done: '✓', indeterminate: '●', new: '○' };

// Option text of the target select: phases get a status marker; the card itself (key = parent key) does not.
export function targetText(t: { key: string; label: string; statusCategory: string }, parentKey: string): string {
  return t.key === parentKey ? `${t.label} · ${t.key}` : `${TARGET_MARK[t.statusCategory] ?? ''} ${t.label} · ${t.key}`;
}
