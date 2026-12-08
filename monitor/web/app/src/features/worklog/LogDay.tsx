import * as Dialog from '@radix-ui/react-dialog';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { WorklogBody } from '@work-monitor/shared';
import { useEffect, useRef, useState } from 'react';
import { ApiError, getJson, postJson } from '../../api/client';
import { CloseButton } from '../../app/CloseButton';
import { Clock } from '../../app/icons';
import { BTN_PRIMARY, BTN_SECONDARY, OVERLAY, PILL } from '../../app/ui';
import { type DayItem, DaySchema, type WorklogReply } from './draft';
import { fmtH } from './format';
import { FIELD, TINT_ERR, TINT_OK, TINT_WARN } from './styles';

type Tone = 'busy' | 'ok' | 'error' | 'unsure';

// What the user will send for one card. `unsure`: the answer was lost, so the time may already be in Jira.
interface Row {
  checked: boolean;
  hours: string;
  comment: string;
  status: { tone: Tone; text: string } | null;
}

const TINT: Record<Tone, string> = { busy: TINT_WARN, ok: TINT_OK, error: TINT_ERR, unsure: TINT_ERR };

function seedRows(items: DayItem[]): Record<string, Row> {
  return Object.fromEntries(items.map((item) => [item.key, { checked: true, hours: String(item.hours), comment: '', status: null }]));
}

function errorText(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Không tải được giờ trong ngày';
}

// The native date input follows the browser's locale order (12/06/2026 in US), so the day is also spelled out in Vietnamese.
function dayText(isoDate: string): string {
  if (!isoDate) return '';
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

// The day's drafts, one row per card; checked rows are logged one after another, each to the card itself.
function LogDayBody({ onClose }: { onClose: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [sending, setSending] = useState(false);
  const alive = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const query = useQuery({
    queryKey: ['worklog-day', picked],
    queryFn: ({ signal }) => getJson(`/api/worklog-day${picked ? `?date=${picked}` : ''}`, DaySchema, signal),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const data = query.data;
  const items = data?.items ?? [];
  const date = picked ?? data?.date ?? '';

  // A new answer (first load, or another date) starts the rows over.
  useEffect(() => {
    if (data) setRows(seedRows(data.items));
  }, [data]);

  const setRow = (key: string, patch: Partial<Row>) => setRows((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } as Row }));
  const checked = items.flatMap((item) => {
    const row = rows[item.key];
    return row?.checked ? [{ item, row }] : [];
  });
  const total = checked.reduce((sum, { row }) => sum + (Number(row.hours) || 0), 0);

  // One POST at a time; a failed row stays checked so the next click retries only it. Stops when the dialog closes.
  async function sendChecked() {
    setSending(true);
    for (const { item, row } of checked) {
      if (!alive.current) break;
      setRow(item.key, { status: { tone: 'busy', text: 'Đang gửi…' } });
      try {
        const reply = await postJson<WorklogReply>('/api/worklog', {
          key: item.key,
          target: item.key,
          date,
          hours: Number(row.hours),
          remaining: null,
          comment: row.comment,
        } satisfies WorklogBody);
        const text = [reply.queued ? 'Đã xếp hàng' : '✓ Đã log', reply.warning].filter(Boolean).join(' · ');
        setRow(item.key, { checked: false, status: { tone: 'ok', text } });
      } catch (err) {
        if (err instanceof ApiError) setRow(item.key, { status: { tone: 'error', text: err.reason } });
        else
          setRow(item.key, {
            checked: false,
            status: { tone: 'unsure', text: 'Lỗi mạng — có thể đã log, kiểm tra Jira trước khi log lại' },
          });
      }
    }
    if (alive.current) setSending(false);
  }

  return (
    <div className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-3">
        <Dialog.Title className="flex-1 text-[17px] font-bold">Log ngày</Dialog.Title>
        <CloseButton onClick={onClose} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col items-start gap-1.5 text-sm text-muted">
          Ngày
          <input type="date" value={date} disabled={sending} onChange={(e) => setPicked(e.target.value)} className={FIELD} />
        </label>
        <span className="pb-2 text-sm text-muted">{dayText(date)}</span>
      </div>

      {query.error && (
        <p role="alert" className={`${PILL} ${TINT_ERR} self-start`}>
          {errorText(query.error)}
        </p>
      )}
      {!data && !query.error && <p className="text-sm text-muted">Đang tải…</p>}
      {data && items.length === 0 && (
        <p className="text-sm text-muted">Chưa có giờ nháp cho ngày này. Giờ nháp được tạo khi agent chạy hoặc khi bạn bấm Giờ trên thẻ.</p>
      )}

      {items.length > 0 && (
        <ul className="flex flex-col gap-2">
          {items.map((item) => {
            const row = rows[item.key];
            if (!row) return null;
            const locked = row.status?.tone === 'ok' || row.status?.tone === 'unsure';
            const disabled = sending || locked;
            return (
              <li key={item.key} className="flex flex-wrap items-center gap-2 rounded-xl bg-bg px-3 py-2">
                <input
                  type="checkbox"
                  aria-label={`Chọn ${item.key}`}
                  checked={row.checked}
                  disabled={disabled}
                  onChange={(e) => setRow(item.key, { checked: e.target.checked })}
                  className="accent-accent"
                />
                <div className="min-w-0 flex-1 basis-40">
                  <div className="text-sm font-semibold">{item.key}</div>
                  <div className="truncate text-xs text-muted">{item.title}</div>
                </div>
                {item.jiraHours > 0 && (
                  <span
                    role="img"
                    className="text-xs text-muted"
                    title="Đã log trên Jira ngày này"
                    aria-label={`Đã log trên Jira ${item.key}`}
                  >
                    {`Jira ${fmtH(item.jiraHours)}`}
                  </span>
                )}
                <input
                  type="number"
                  step="0.25"
                  min="0"
                  aria-label={`Giờ ${item.key}`}
                  value={row.hours}
                  disabled={disabled}
                  onChange={(e) => setRow(item.key, { hours: e.target.value })}
                  className={`${FIELD} w-24`}
                />
                <input
                  type="text"
                  aria-label={`Ghi chú ${item.key}`}
                  placeholder={item.title}
                  value={row.comment}
                  disabled={disabled}
                  onChange={(e) => setRow(item.key, { comment: e.target.value })}
                  className={`${FIELD} min-w-0 flex-1 basis-48`}
                />
                {row.status && <span className={`${PILL} ${TINT[row.status.tone]}`}>{row.status.text}</span>}
              </li>
            );
          })}
        </ul>
      )}

      {/* The × in the title is the only close button: the footer only carries the send action. */}
      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <span className="text-sm text-muted">{`Tổng ${fmtH(total)} · ${checked.length} mục`}</span>
          <button type="button" onClick={sendChecked} disabled={sending || checked.length === 0} className={BTN_PRIMARY}>
            {`Ghi ${checked.length} mục lên Jira`}
          </button>
        </div>
      )}
    </div>
  );
}

// Its own Radix dialog (not DialogHost): the caller owns the open state. The body mounts only while open.
export function LogDayDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={`${OVERLAY} z-40`} />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-40 max-h-[90vh] w-[min(640px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-[20px] border border-line bg-panel text-text shadow-card"
          aria-describedby={undefined}
        >
          <LogDayBody onClose={() => onOpenChange(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function LogDayButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label="Log ngày" title="Log giờ cả ngày" onClick={() => setOpen(true)} className={BTN_SECONDARY}>
        <Clock />
        <span className="hidden 2xl:inline">Log ngày</span>
      </button>
      <LogDayDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
