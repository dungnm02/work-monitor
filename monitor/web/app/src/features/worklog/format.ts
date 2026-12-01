import type { Card } from '@work-monitor/shared';

// Hours as the old board shows them: '—' for no value, at most two decimals.
export function fmtH(h: number | null | undefined): string {
  return h == null ? '—' : `${+(+h).toFixed(2)}h`;
}

const TARGET_MARK: Record<string, string> = { done: '✓', indeterminate: '●', new: '○' };

// Option text of the target select: phases get a status marker; the card itself (key = parent key) does not.
export function targetText(t: { key: string; label: string; statusCategory: string }, parentKey: string): string {
  return t.key === parentKey ? `${t.label} · ${t.key}` : `${TARGET_MARK[t.statusCategory] ?? ''} ${t.label} · ${t.key}`;
}

// A step ended (old board rule): an AI step handed over to you / others (not a quota stop, not urgent), or the card reached done.
// Returns the `key|since` id the prompt is remembered by, or null.
export function stepEnded(
  prevColumn: string | null | undefined,
  card: Pick<Card, 'key' | 'since' | 'column' | 'urgent' | 'reason'>,
): string | null {
  if (prevColumn == null) return null;
  const id = `${card.key}|${card.since}`;
  if (
    prevColumn === 'ai' &&
    (card.column === 'you' || card.column === 'others') &&
    !card.urgent &&
    !String(card.reason || '').startsWith('Hết quota')
  )
    return id;
  if (prevColumn !== 'done' && card.column === 'done') return id;
  return null;
}

// Prompt when the draft has at least 0.25 h, and at least 0.25 h more than when the user dismissed it.
export function shouldPrompt(hours: number, dismissedAt: number | undefined): boolean {
  return hours >= 0.25 && (dismissedAt == null || hours >= dismissedAt + 0.25);
}
