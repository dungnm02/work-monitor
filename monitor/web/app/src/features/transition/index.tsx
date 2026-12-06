import { useQueryClient } from '@tanstack/react-query';
import type { BoardState, TransitionBody, TransitionTarget } from '@work-monitor/shared';
import { useRef, useState } from 'react';
import { ApiError, postJson } from '../../api/client';
import { STATE_KEY } from '../../api/useBoardState';
import { type DialogProps, useDialogActions } from '../../app/dialog';
import { BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY, PILL } from '../../app/ui';

const ERROR_TINT = 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]';
const OK_TINT = 'bg-done text-done-ink';

// Confirmed Jira sub-task changes (old board: openTransition, sendTransition). Nothing is written until the user confirms.
const FROM: Record<string, string> = { new: '○ To Do', indeterminate: '● In Progress', done: '✓ Done' };
const toLabel = (to: string) => (to === 'done' ? 'Done' : 'In Progress');

interface Item {
  issue: string;
  label: string;
  to: string;
}
interface Result {
  issue: string;
  ok: boolean;
  skipped?: string;
  error?: string;
}
interface Reply {
  ok: boolean;
  results?: Result[];
  queued?: boolean;
  warning?: string;
}
interface Outcome {
  results: Map<string, Result>;
  queued: boolean;
  summary: string;
  retry: Item[]; // per-item failures: the retry button sends only these
  noAnswer: boolean; // timeout or dropped: Jira may already have changed, so no resend
}

function outcomeOf(list: Item[], reply: Reply): Outcome {
  const queued = reply.queued === true;
  if (!Array.isArray(reply.results))
    return { results: new Map(), queued, summary: 'Không cập nhật được sub-task', retry: [], noAnswer: false };
  const all = reply.results;
  const results = new Map(all.map((r) => [r.issue, r]));
  const failed = all.filter((r) => !r.ok);
  const parts: string[] = [];
  if (failed.length) {
    parts.push(`Lỗi ${failed.length}/${all.length} — ${failed.map((r) => `${r.issue}: ${r.error || 'lỗi'}`).join(' · ')}`);
  } else {
    // Skipped items (already in the target state, or already queued) are ok but counted apart.
    const applied = all.filter((r) => r.ok && !r.skipped).length;
    const skipped = all.filter((r) => r.skipped).length;
    if (applied) parts.push(queued ? `Đã xếp hàng ${applied} thay đổi — gửi ở lần đồng bộ tới` : `Đã cập nhật ${applied} sub-task`);
    else parts.push('Không có thay đổi mới');
    if (skipped) parts.push(`${skipped} mục bỏ qua (đã đúng/đã xếp hàng)`);
  }
  if (reply.warning) parts.push(reply.warning);
  return { results, queued, summary: parts.join(' · '), retry: list.filter((it) => results.get(it.issue)?.ok === false), noAnswer: false };
}

function rowResult(r: Result, queued: boolean): string {
  if (!r.ok) return `Lỗi: ${r.error || 'lỗi'}`;
  if (r.skipped) return r.skipped;
  return queued ? 'đã xếp hàng' : 'đã cập nhật';
}

export function TransitionDialog({ request }: DialogProps<'transition'>) {
  const { key } = request;
  const { close } = useDialogActions();
  const queryClient = useQueryClient();
  // Snapshot at open, as the old board did: the proposals the user saw when the dialog opened.
  const [snap] = useState(() => {
    const state = queryClient.getQueryData<BoardState>(STATE_KEY);
    const card = state?.cards.find((c) => c.key === key);
    return {
      agent: state?.jira?.adapter === 'agent',
      phases: card?.phases ?? [],
      parentStatus: card?.statusCategory ?? '',
      items: (card?.proposals ?? []) as Item[],
    };
  });
  const [picked, setPicked] = useState<boolean[]>(() => snap.items.map(() => true));
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const inFlight = useRef(false); // a ref, not state: a second click before the re-render must not send again

  async function send(list: Item[]) {
    if (inFlight.current || list.length === 0) return;
    inFlight.current = true;
    setBusy(true);
    setOutcome(null);
    try {
      const reply = await postJson<Reply>('/api/transition', {
        key,
        items: list.map(({ issue, to }) => ({ issue, to: to as TransitionTarget })),
      } satisfies TransitionBody);
      setOutcome(outcomeOf(list, reply));
    } catch (err) {
      // An answer with an error status (ApiError) is safe to resend. No answer (timeout / dropped) is not.
      setOutcome(
        err instanceof ApiError
          ? { results: new Map(), queued: false, summary: err.reason, retry: [], noAnswer: false }
          : {
              results: new Map(),
              queued: false,
              summary: `${err instanceof Error ? err.message : 'Không gửi được yêu cầu'} — có thể đã đổi trạng thái, kiểm tra Jira trước khi thử lại`,
              retry: [],
              noAnswer: true,
            },
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const chosen = snap.items.filter((_, i) => picked[i]);
  const noAnswer = outcome?.noAnswer ?? false;
  const hasResults = outcome !== null && outcome.results.size > 0;
  const confirmLabel = snap.agent ? 'Xếp hàng gửi lên Jira' : 'Ghi lên Jira';
  const note = snap.agent
    ? 'Thay đổi sẽ được xếp hàng, agent gửi lên Jira ở lần đồng bộ tới (dữ liệu chung). Bỏ chọn mục không muốn đổi.'
    : 'Thay đổi sẽ ghi lên Jira (dữ liệu chung). Bỏ chọn mục không muốn đổi.';

  return (
    <section className="flex flex-col gap-3 p-5">
      <h2 className="text-[17px] font-bold">{`Cập nhật trạng thái sub-task · ${key}`}</h2>
      {snap.items.length === 0 ? (
        <p className="text-sm text-muted">{`${key} không còn đề xuất nào`}</p>
      ) : (
        <>
          <p className="text-sm text-muted">{note}</p>
          <div className="flex flex-col gap-2">
            {snap.items.map((item, i) => {
              // The parent task (its key) shows the card's own status; a sub-task shows its phase status.
              const ph = snap.phases.find((p) => p.key === item.issue);
              const from = FROM[item.issue === key ? snap.parentStatus : (ph?.statusCategory ?? '')] ?? '';
              const r = outcome?.results.get(item.issue);
              return (
                <label key={item.issue} className="flex flex-wrap items-center gap-2 rounded-xl bg-bg px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={picked[i]}
                    disabled={busy || noAnswer || hasResults}
                    onChange={() => setPicked((prev) => prev.map((v, j) => (j === i ? !v : v)))}
                  />
                  <span>{`${item.label} · ${item.issue}: ${from} → ${toLabel(item.to)}`}</span>
                  {r && <span className={`${PILL} ${r.ok ? OK_TINT : ERROR_TINT}`}>{rowResult(r, outcome?.queued ?? false)}</span>}
                </label>
              );
            })}
          </div>
        </>
      )}
      {outcome && (
        <p role="status">
          <span className={`${PILL} ${outcome.retry.length > 0 || outcome.noAnswer || outcome.results.size === 0 ? ERROR_TINT : OK_TINT}`}>
            {outcome.summary}
          </span>
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={BTN_GHOST} onClick={close}>
          {outcome ? 'Đóng' : 'Huỷ'}
        </button>
        {outcome && outcome.retry.length > 0 && (
          <button type="button" disabled={busy} className={BTN_SECONDARY} onClick={() => void send(outcome.retry)}>
            Thử lại mục lỗi
          </button>
        )}
        {snap.items.length > 0 && !noAnswer && !hasResults && (
          <button type="button" disabled={busy || chosen.length === 0} className={BTN_PRIMARY} onClick={() => void send(chosen)}>
            {confirmLabel}
          </button>
        )}
      </div>
    </section>
  );
}
