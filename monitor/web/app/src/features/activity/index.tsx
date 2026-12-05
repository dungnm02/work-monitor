import type { BoardState, Running } from '@work-monitor/shared';
import { type ReactNode, useEffect, useState } from 'react';
import { CloseButton } from '../../app/CloseButton';
import { Activity } from '../../app/icons';
import { BTN_SECONDARY } from '../../app/ui';
import { minutesSince } from '../../board/format';
import { jsonEqual, useBoardSelect } from '../run/boardSelect';
import { type ActivityItem, clearFinished, retryItem, setActivityOpen, useActivityState } from './store';

// What the server reports that the panel shows next to the tracked items: runs the runner started, and the Jira sync.
interface ServerWork {
  runs: Running[];
  actions: Array<{ id: string; label: string }>;
  syncing: boolean;
}
const NO_WORK: ServerWork = { runs: [], actions: [], syncing: false };
const serverWork = (state: BoardState): ServerWork => ({
  runs: state.runner?.enabled ? (state.runner.running ?? []) : [],
  actions: state.runner?.enabled ? ((state.runner.actions ?? []) as ServerWork['actions']) : [],
  syncing: Boolean((state.jira as { syncing?: unknown } | undefined)?.syncing),
});

// A tracked 'Chạy …' item is left out while the server lists a run with the same key: that run is shown instead.
function visibleItems(items: readonly ActivityItem[], runKeys: Set<string>): ActivityItem[] {
  return items.filter((a) => !(a.kind === 'run' && a.status === 'running' && a.key !== undefined && runKeys.has(a.key)));
}

// Header button: the running count, ⚠ when the newest finished request failed and the panel was not opened since.
export function ActivityButton() {
  const { items, open, seen } = useActivityState();
  const work = useBoardSelect(serverWork, jsonEqual) ?? NO_WORK;
  const runKeys = new Set(work.runs.map((r) => r.key));
  const running = visibleItems(items, runKeys).filter((a) => a.status === 'running').length + work.runs.length + (work.syncing ? 1 : 0);
  const lastDone = [...items].reverse().find((a) => a.status !== 'running');
  const unseen = !seen && lastDone?.status === 'error';
  const label = (running ? `Tiến trình (${running})` : 'Tiến trình') + (unseen ? ' ⚠' : '');
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={label}
      title="Lệnh đang chạy và kết quả gần đây"
      onClick={() => setActivityOpen(!open)}
      className={BTN_SECONDARY}
    >
      <Activity />
      <span className="hidden 2xl:inline">{label}</span>
      {(running > 0 || unseen) && (
        <span aria-hidden="true" className="2xl:hidden">
          {(running ? String(running) : '') + (unseen ? ' ⚠' : '')}
        </span>
      )}
    </button>
  );
}

const mmss = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const clock = (ts: number): string => new Date(ts).toTimeString().slice(0, 5);

// On wide screens the panel starts below the page header so the header buttons stay clickable; narrow screens get full height.
function panelTop(): number {
  if (window.innerWidth < 600) return 0;
  const header = document.querySelector('header');
  // 12 px gap under the header: the panel floats on wide screens.
  return header ? Math.round(header.getBoundingClientRect().bottom) + 12 : 0;
}

interface Row {
  key: string;
  tone: 'running' | 'ok' | 'error';
  icon: string;
  label: string;
  detail?: string;
  time: ReactNode;
  retry?: () => void;
}

// The list of running and recent work: server runs and the Jira sync first, then the tracked items newest first.
// Runs with no output for a while are shown in the error style: the board never kills them, the user decides.
export function ActivityPanel() {
  const { items, open } = useActivityState();
  const work = useBoardSelect(serverWork, jsonEqual) ?? NO_WORK;
  const [now, setNow] = useState(() => Date.now());
  const [top, setTop] = useState(0);

  // Elapsed times tick once a second, only while the panel is open.
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const place = () => setTop(panelTop());
    place();
    window.addEventListener('resize', place);
    // Escape closes the panel, unless a dialog is open on top of it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) setActivityOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!open) return null;

  const actionLabel = (id: string) => work.actions.find((a) => a.id === id)?.label ?? id;
  const runKeys = new Set(work.runs.map((r) => r.key));
  const rows: Row[] = work.runs.map((s) => ({
    key: `run|${s.key}|${s.startedAt}`,
    tone: s.silent ? 'error' : 'running',
    icon: s.silent ? '⚠' : '⏳',
    label: `▶ ${actionLabel(s.action)} · ${s.key}${s.harness ? ` (${s.harness})` : ''}`,
    detail: s.silent ? `⚠ im lặng ${minutesSince(s.lastOutputAt)} phút` : undefined,
    time: mmss(now - Date.parse(s.startedAt)),
  }));
  if (work.syncing) rows.push({ key: 'sync', tone: 'running', icon: '⏳', label: '↻ Đồng bộ Jira', time: '' });
  for (const a of [...visibleItems(items, runKeys)].reverse()) {
    rows.push({
      key: `item|${a.id}`,
      tone: a.status,
      icon: { running: '⏳', ok: '✓', error: '✕' }[a.status],
      label: a.label,
      detail: a.detail || undefined,
      time: a.status === 'running' ? mmss(now - a.startedAt) : clock(a.endedAt),
      retry: a.status === 'error' && a.retry ? () => retryItem(a.id) : undefined,
    });
  }

  return (
    <aside
      aria-label="Tiến trình"
      className="fixed right-0 bottom-0 z-20 flex w-[min(420px,100vw)] flex-col border border-line bg-panel shadow-card min-[600px]:right-3 min-[600px]:bottom-3 min-[600px]:w-[min(420px,calc(100vw-24px))] min-[600px]:rounded-[20px]"
      style={{ top }}
    >
      <div className="flex items-center gap-2 px-5 pt-4 pb-2">
        <h2 className="flex-1 text-[17px] font-bold">Tiến trình</h2>
        <button
          type="button"
          onClick={() => clearFinished()}
          className="rounded-lg bg-chip px-2.5 py-1 text-xs font-semibold text-text hover:brightness-95"
        >
          Xoá mục đã xong
        </button>
        <CloseButton onClick={() => setActivityOpen(false)} />
      </div>
      <div className="flex flex-1 flex-col gap-2 overflow-auto p-3 pt-1">
        {rows.length === 0 && <p className="px-2 py-1 text-xs text-muted">Chưa có tiến trình nào.</p>}
        {rows.map((row) => (
          <div
            key={row.key}
            className={`flex items-start gap-2 rounded-xl px-3 py-2 text-xs ${row.tone === 'error' ? 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]' : 'bg-bg'}`}
          >
            <span aria-hidden="true">{row.icon}</span>
            <div className="min-w-0 flex-1">
              <div className="font-medium">{row.label}</div>
              {row.detail && <div className="text-muted">{row.detail}</div>}
            </div>
            <span className="font-mono text-muted tabular-nums">{row.time}</span>
            {row.retry && (
              <button
                type="button"
                onClick={row.retry}
                className="rounded-lg bg-chip px-2.5 py-1 font-semibold text-text hover:brightness-95"
              >
                Thử lại
              </button>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
