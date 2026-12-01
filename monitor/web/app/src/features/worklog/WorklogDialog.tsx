import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ApiError, getJson, postJson } from '../../api/client';
import { type DialogProps, useDialogActions } from '../../app/dialog';
import { useToast } from '../../app/toast';
import { type Draft, DraftSchema, type WorklogReply } from './draft';
import { fmtH, targetText } from './format';
import { dismissed, markPending, useWorklogStore } from './store';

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
        <h2 className="text-sm font-semibold">{`⏱ Log giờ · ${key}`}</h2>
        {query.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorText(query.error, 'Không tải được nháp giờ')}
          </p>
        ) : (
          <p className="text-sm text-muted">Đang tải nháp…</p>
        )}
        <div className="flex justify-end">
          <button type="button" onClick={close} className="rounded-md border border-line px-3 py-1.5 text-sm">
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
    };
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

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 p-5">
      <h2 className="text-sm font-semibold">{`⏱ Log giờ · ${key}`}</h2>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Log vào
        <select
          value={form.target}
          onChange={(e) => set({ target: e.target.value })}
          className="rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-text"
        >
          {draft.targets.map((t) => (
            <option key={t.key} value={t.key}>
              {targetText(t, draft.key)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Ngày
        <select
          value={form.date}
          disabled={query.isFetching}
          onChange={(e) => setDate(e.target.value)}
          className="rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-text"
        >
          {draft.dates.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Số giờ
        <input
          type="number"
          step="0.25"
          min="0.25"
          max="12"
          required
          value={form.hours}
          onChange={(e) => set({ hours: e.target.value })}
          className="rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-text"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Set remaining (giờ)
        <input
          type="number"
          step="0.25"
          min="0"
          max="999"
          placeholder="trống = auto"
          value={form.remaining}
          onChange={(e) => set({ remaining: e.target.value })}
          className="rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-text"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Comment
        <textarea
          maxLength={4000}
          rows={3}
          value={form.comment}
          onChange={(e) => set({ comment: e.target.value })}
          className="rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-text"
        />
      </label>
      <div className="text-xs text-muted">
        {info}
        {inFlight && !sending ? ' · đang gửi log trước đó…' : ''}
      </div>
      {over && <div className="text-xs font-semibold text-warn">⚠ Vượt 1.5× OE</div>}
      {query.error && (
        <p role="alert" className="text-xs text-danger">
          {errorText(query.error, 'Không tải được nháp giờ')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={close} className="rounded-md border border-line px-3 py-1.5 text-sm">
          Huỷ
        </button>
        <button
          type="submit"
          disabled={busy || noRetry}
          className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-on-accent disabled:opacity-50"
        >
          Log
        </button>
      </div>
    </form>
  );
}
