import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { WorklogBody } from '@work-monitor/shared';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ApiError, getJson, postJson } from '../../api/client';
import { type DialogProps, useDialogActions } from '../../app/dialog';
import { useToast } from '../../app/toast';
import { BTN_GHOST, BTN_PRIMARY, PILL } from '../../app/ui';
import { type Draft, DraftSchema, type WorklogReply } from './draft';
import { fmtH, targetText } from './format';
import { dismissed, markPending, useWorklogStore } from './store';
import { FIELD, TINT_ERR, TINT_WARN } from './styles';

// The form's values as text (the inputs), seeded from the draft of one date.
interface FormState {
  date: string;
  target: string;
  hours: string;
  remaining: string;
  comment: string;
}

// The draft as the form first shows it: the hours of that day; the target stays when it still exists.
function seed(draft: Draft, prev: FormState | null): FormState {
  const keep = prev && draft.targets.some((t) => t.key === prev.target);
  return {
    date: draft.date,
    target: keep && prev ? prev.target : draft.target,
    hours: draft.hours ? String(draft.hours) : '',
    remaining: prev?.remaining ?? '',
    comment: prev?.comment ?? '',
  };
}

function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.reason;
  return err instanceof Error && err.message ? err.message : fallback;
}

// Log giờ for one card (⏱). The draft is per card per day; the default target is the current phase's sub-task.
// Nothing is written to Jira until the user submits; the dialog stays open until the server answers.
export function WorklogDialog({ request }: DialogProps<'worklog'>) {
  const { key } = request;
  const { close } = useDialogActions();
  const toast = useToast();
  const { pending } = useWorklogStore();
  const [date, setDate] = useState<string | undefined>(request.date);
  const [form, setForm] = useState<FormState | null>(null);
  const [sending, setSending] = useState(false);
  // A lost answer: the time may already be in Jira, so Log stays off (no retry button, as the old board).
  const [noRetry, setNoRetry] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const query = useQuery({
    queryKey: ['worklog-draft', key, date ?? null],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ key });
      if (date) params.set('date', date);
      return getJson(`/api/worklog-draft?${params.toString()}`, DraftSchema, signal);
    },
    placeholderData: keepPreviousData,
    retry: false,
  });
  const draft = query.data;

  // A new draft (first load, or another date) reseeds the form; remaining and comment survive a date change.
  useEffect(() => {
    if (!draft) return;
    setForm((prev) => (prev?.date === draft.date ? prev : seed(draft, prev)));
  }, [draft]);

  const current = draft && form ? (draft.targets.find((t) => t.key === form.target) ?? draft.targets[0]) : undefined;

  if (!draft || !form || !current) {
    return (
      <div className="flex flex-col gap-3 p-5">
        {query.error ? (
          <p role="alert" className={`${PILL} ${TINT_ERR} self-start`}>
            {errorText(query.error, 'Không tải được nháp giờ')}
          </p>
        ) : (
          <p className="text-sm text-muted">Đang tải nháp…</p>
        )}
        <div className="flex justify-end">
          <button type="button" onClick={close} className={BTN_GHOST}>
            Huỷ
          </button>
        </div>
      </div>
    );
  }

  const hoursNow = Number(form.hours) || 0;
  const over = Boolean(current?.oe && (current.logged ?? 0) + hoursNow > 1.5 * current.oe);
  const pendingId = `${key}|${form.date}`;
  // A POST for this card and day is in flight: this dialog's own, or one left by a dialog closed meanwhile.
  const inFlight = pending.has(pendingId);
  const busy = sending || inFlight;
  const set = (patch: Partial<FormState>) => setForm((prev) => (prev ? { ...prev, ...patch } : prev));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || busy || noRetry) return;
    const body = {
      key,
      target: form.target,
      date: form.date,
      hours: Number(form.hours),
      remaining: form.remaining === '' ? null : Number(form.remaining),
      comment: form.comment,
    } satisfies WorklogBody;
    const label = `${body.target}${body.target !== key ? ` (${key})` : ''}`;
    setSending(true);
    setError(null);
    markPending(pendingId, true);
    try {
      const reply = await postJson<WorklogReply>('/api/worklog', body);
      dismissed.delete(pendingId);
      const text = reply.queued
        ? ['Đã xếp hàng — agent sẽ gửi lên Jira ở lần đồng bộ tới', reply.warning].filter(Boolean).join(' · ')
        : reply.warning || `Đã log ${body.hours}h cho ${label}`;
      toast(text, { ok: true });
      if (mounted.current) close();
    } catch (err) {
      if (!mounted.current) return;
      if (err instanceof ApiError) {
        setError(err.reason);
      } else {
        setNoRetry(true);
        setError(`${errorText(err, 'Không log được giờ')} — có thể đã log, kiểm tra Jira trước khi log lại`);
      }
    } finally {
      markPending(pendingId, false);
      if (mounted.current) setSending(false);
    }
  }

  const info = `Nháp hôm đó ${fmtH(draft.hours)} · ${current.key} đã log ${fmtH(current.logged)} · OE ${fmtH(current.oe)} · còn ${fmtH(current.remaining)}`;

  // Card drawers always carry the card's key and title in their header, so the form has no heading of its own.
  return (
    <form onSubmit={submit} className="flex max-w-2xl flex-col gap-3 p-5">
      <label className="flex flex-col gap-1.5 text-xs text-muted">
        Log vào
        <select value={form.target} onChange={(e) => set({ target: e.target.value })} className={FIELD}>
          {draft.targets.map((t) => (
            <option key={t.key} value={t.key}>
              {targetText(t, draft.key)}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
        <label className="flex flex-col justify-end gap-1.5 text-xs text-muted">
          Ngày
          <select value={form.date} disabled={query.isFetching} onChange={(e) => setDate(e.target.value)} className={FIELD}>
            {draft.dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col justify-end gap-1.5 text-xs text-muted">
          Số giờ *
          <input
            type="number"
            step="0.25"
            min="0.25"
            max="12"
            required
            value={form.hours}
            onChange={(e) => set({ hours: e.target.value })}
            // The browser's own message is English; this one covers both an empty field and an out-of-range value.
            onInvalid={(e) => e.currentTarget.setCustomValidity('Nhập số giờ từ 0.25 đến 12')}
            onInput={(e) => e.currentTarget.setCustomValidity('')}
            className={FIELD}
          />
        </label>
        <label className="flex flex-col justify-end gap-1.5 text-xs text-muted">
          Đặt lại còn lại (giờ) — để trống: tự tính
          <input
            type="number"
            step="0.25"
            min="0"
            max="999"
            value={form.remaining}
            onChange={(e) => set({ remaining: e.target.value })}
            className={FIELD}
          />
        </label>
      </div>
      {/* The summary sits under the hours it explains, where the user looks while typing them. */}
      <div className="text-xs text-muted">
        {info}
        {inFlight && !sending ? ' · đang gửi log trước đó…' : ''}
      </div>
      <label className="flex flex-col gap-1.5 text-xs text-muted">
        Comment
        <textarea maxLength={4000} rows={3} value={form.comment} onChange={(e) => set({ comment: e.target.value })} className={FIELD} />
      </label>
      {over && <div className={`${PILL} ${TINT_WARN} self-start`}>⚠ Vượt 1.5× OE</div>}
      {query.error && (
        <p role="alert" className={`${PILL} ${TINT_ERR} self-start`}>
          {errorText(query.error, 'Không tải được nháp giờ')}
        </p>
      )}
      {error && (
        <p role="alert" className={`${PILL} ${TINT_ERR} self-start`}>
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={close} className={BTN_GHOST}>
          Huỷ
        </button>
        <button type="submit" disabled={busy || noRetry} className={BTN_PRIMARY}>
          Ghi lên Jira
        </button>
      </div>
    </form>
  );
}
