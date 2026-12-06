// Worklog reminder rules, shared by the board server (legacy page) and the web app.
// Injected into the legacy page as source: keep them self-contained (no outer constants or helpers).

// The card fields the rule reads; the board's Card satisfies it.
export interface StepCard {
  key: string;
  since?: string | null;
  column: string;
  urgent?: boolean;
  reason?: string | null;
  waiting?: { reason: string; since: string } | null;
}

// shortcut: detects the usage limit by the reason text from board.columnFromEvent; add a card field if that text changes
export function stepEnded(prevColumn: string | null | undefined, card: StepCard): string | null {
  if (prevColumn == null) return null;
  const id = `${card.key}|${card.since}`;
  if (prevColumn === 'ai' && (card.column === 'you' || !!card.waiting) && !card.urgent && !String(card.reason || '').startsWith('Hết quota')) return id;
  if (prevColumn !== 'done' && card.column === 'done') return id;
  return null;
}

export function shouldPrompt(hours: number, dismissedAt?: number | null): boolean {
  return hours >= 0.25 && (dismissedAt == null || hours >= dismissedAt + 0.25);
}
