import type { BoardState, Card } from '@work-monitor/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getJson } from '../../api/client';
import { useDialogActions } from '../../app/dialog';
import { type Draft, DraftSchema } from './draft';
import { fmtH, shouldPrompt, stepEnded } from './format';
import { LogDayDialog } from './LogDay';
import { dismissed, isPending } from './store';

interface Prompt {
  key: string;
  date: string;
  hours: number;
}

// Asks "Log …?" when a card's step ends (old board rule). Mounted once by App.
export function WorklogReminder({ state }: { state: BoardState | undefined }) {
  const { open } = useDialogActions();
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [logDayOpen, setLogDayOpen] = useState(false);
  const prevColumns = useRef<Map<string, Card['column']> | null>(null);
  // key|since of the step ends already handled: one prompt per step end, as the old board.
  const prompted = useRef(new Set<string>());
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const maybePrompt = useCallback(async (key: string) => {
    let draft: Draft;
    try {
      draft = await getJson(`/api/worklog-draft?key=${encodeURIComponent(key)}`, DraftSchema);
    } catch {
      return;
    }
    const id = `${key}|${draft.date}`;
    if (!mounted.current || !shouldPrompt(draft.hours, dismissed.get(id)) || isPending(id)) return;
    setPrompt({ key, date: draft.date, hours: draft.hours });
  }, []);

  useEffect(() => {
    if (!state) return;
    const prev = prevColumns.current;
    prevColumns.current = new Map(state.cards.map((c) => [c.key, c.column]));
    // The first state the page loads is not a step end.
    if (!prev) return;
    for (const card of state.cards) {
      const id = stepEnded(prev.get(card.key), card);
      if (id && !prompted.current.has(id)) {
        prompted.current.add(id);
        void maybePrompt(card.key);
      }
    }
  }, [state, maybePrompt]);

  return (
    <>
      {prompt && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-40 flex items-center gap-2 rounded-xl border border-ai-line bg-panel px-3 py-2 text-sm shadow-lg"
        >
          <span>{`Log ${fmtH(prompt.hours)} cho ${prompt.key}?`}</span>
          <button
            type="button"
            onClick={() => {
              setPrompt(null);
              open({ kind: 'worklog', key: prompt.key });
            }}
            className="rounded-md bg-accent px-2 py-1 text-xs font-medium text-on-accent"
          >
            Log
          </button>
          <button
            type="button"
            onClick={() => {
              setPrompt(null);
              setLogDayOpen(true);
            }}
            className="rounded-md bg-chip px-2 py-1 text-xs font-medium text-text"
          >
            Log ngày
          </button>
          <button
            type="button"
            aria-label="Bỏ qua"
            title="Bỏ qua"
            onClick={() => {
              dismissed.set(`${prompt.key}|${prompt.date}`, prompt.hours);
              setPrompt(null);
            }}
            className="rounded-md px-1.5 py-0.5 text-muted hover:bg-chip"
          >
            ✕
          </button>
        </div>
      )}
      <LogDayDialog open={logDayOpen} onOpenChange={setLogDayOpen} />
    </>
  );
}
