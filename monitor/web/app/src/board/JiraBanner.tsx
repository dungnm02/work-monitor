import type { BoardState, OutboxFailure } from '@work-monitor/shared';
import { useState } from 'react';
import { postJson } from '../api/client';
import { BTN_SECONDARY, TINT_DANGER } from '../app/ui';

const SMALL_BUTTON = `${BTN_SECONDARY} !min-h-8 !px-2.5 !text-xs`;
const DANGER_BANNER = `rounded-xl px-4 py-2.5 text-sm ${TINT_DANGER}`;

// Shown when the last Jira read failed (the board keeps the last good sprint on screen) or a queued Jira write failed.
// A failed write keeps its card flagged and its hours in the draft until the user retries or dismisses it.
export function JiraBanner({ state }: { state: BoardState }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Collapsed by default: the failure list takes the board's space only when the user asks for it.
  const [open, setOpen] = useState(false);
  const syncError = typeof state.jira?.syncError === 'string' ? state.jira.syncError : null;
  const error = [state.jira?.error, syncError].filter(Boolean).join(' · ');
  const failures = state.jira?.failures ?? [];
  if (!error && !failures.length) return null;

  const act = async (kind: 'retry' | 'dismiss', failure: OutboxFailure) => {
    setBusy(failure.id);
    setActionError(null);
    try {
      await postJson(`/api/outbox/${kind}`, { id: failure.id });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Không gửi được yêu cầu');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-5 mt-3 flex flex-col gap-2">
      {error && (
        <div role="alert" className={DANGER_BANNER}>
          {`Không tải được Jira (${state.jira?.adapter ?? '?'}): ${error}`}
        </div>
      )}
      {failures.length > 0 && (
        <section aria-label={`${failures.length} việc Jira thất bại`} className={DANGER_BANNER}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold">{`${failures.length} việc Jira thất bại`}</div>
            <button type="button" className={SMALL_BUTTON} aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Ẩn' : 'Xem'}
            </button>
          </div>
          {open && (
            <ul className="mt-1 flex flex-col gap-1.5">
              {failures.map((failure) => (
                <li key={failure.id} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">{failure.text}</span>
                  <button
                    type="button"
                    className={SMALL_BUTTON}
                    disabled={busy !== null}
                    aria-label={`Thử lại ${failure.text}`}
                    onClick={() => void act('retry', failure)}
                  >
                    Thử lại
                  </button>
                  <button
                    type="button"
                    className={SMALL_BUTTON}
                    disabled={busy !== null}
                    aria-label={`Bỏ qua ${failure.text}`}
                    onClick={() => void act('dismiss', failure)}
                  >
                    Bỏ qua
                  </button>
                </li>
              ))}
            </ul>
          )}
          {actionError && <div className="mt-1 text-xs font-semibold">{actionError}</div>}
        </section>
      )}
    </div>
  );
}
