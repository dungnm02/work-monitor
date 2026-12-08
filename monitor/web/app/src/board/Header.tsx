import * as Popover from '@radix-ui/react-popover';
import type { BoardState } from '@work-monitor/shared';
import { useEffect, useRef, useState } from 'react';
import { postJson } from '../api/client';
import { useDialogActions } from '../app/dialog';
import { Gear, Refresh, Report } from '../app/icons';
import { useToast } from '../app/toast';
import { BTN_SECONDARY } from '../app/ui';
import { ActivityButton } from '../features/activity';
import { track } from '../features/activity/store';
import { NotifyButton } from '../features/notify';
import { LogDayButton } from '../features/worklog';
import { CapacityBar } from './CapacityBar';
import { sprintText } from './format';

type Runner = Extract<NonNullable<BoardState['runner']>, { enabled: true }>;
type HarnessInfo = { scoped?: boolean; summary?: string | null };
type RefreshReply = { ok?: boolean; reason?: string; syncing?: boolean; started?: boolean };

// Header buttons: the "Soft" secondary button (36 px high).
export const HEADER_BUTTON = BTN_SECONDARY;

// One height for every header status chip (WIP, runner, sync), so they line up on the same row.
const HEADER_CHIP = 'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold';

function WipChip({ wip }: { wip: BoardState['wip'] }) {
  const tone = wip.over ? 'bg-danger text-on-accent' : wip.slots >= wip.limit ? 'bg-you text-you-line' : 'bg-chip text-text';
  return (
    <span
      className={`${HEADER_CHIP} ${tone}`}
      title="Slot: task đang làm (AI đang chạy + Bạn đang làm) / giới hạn WIP · Review: review đang làm / giới hạn"
    >
      {`Slot ${wip.slots}/${wip.limit} · Review ${wip.reviews}/${wip.reviewLimit}${wip.over ? ' — VƯỢT GIỚI HẠN' : ''}`}
    </span>
  );
}

// The harnesses come from the per-skill settings (already resolved: each skill's override or the default), so the
// chip shows what the enabled skills really run on. Which harness cannot restrict its own permissions gets a warning
// mark. The details open in a popover from a button, so keyboard and touch users reach them too (a title tooltip on a
// span is not focusable).
function RunnerPill({ runner }: { runner: Runner }) {
  const info = (runner.harnessInfo ?? {}) as Record<string, HarnessInfo | undefined>;
  const agents = runner.agents ?? [];
  const skills = agents.filter((a) => a.enabled !== false);
  const fallback = agents.length === 0;
  const used = fallback
    ? [...new Set([runner.harness, runner.reviewHarness].filter((h): h is string => !!h))]
    : [...new Set(skills.map((a) => a.harness).filter((h): h is string => !!h))];
  const unscoped = used.filter((h) => !!info[h] && !info[h]?.scoped);
  const mark = (h: string | null | undefined) => (h && unscoped.includes(h) ? ' ⚠️' : '');
  const trigger = `▶ ${used.length ? used.map((h) => `${h}${mark(h)}`).join(' · ') : '—'}`;
  const rows = fallback
    ? [
        ...(runner.harness ? [`mặc định: ${runner.harness}${mark(runner.harness)}`] : []),
        ...(runner.reviewHarness ? [`review: ${runner.reviewHarness}${mark(runner.reviewHarness)}`] : []),
      ]
    : skills.map((a) => `${a.name}: ${a.harness ?? '—'}${mark(a.harness)}`);
  const details = unscoped.map(
    (h) => `${h}: quyền do harness tự quyết — ${info[h]?.summary || 'chưa khai báo (monitor/AGENT-SETUP.md bước 5b)'}`,
  );
  return (
    <Popover.Root>
      <Popover.Trigger className={`${HEADER_CHIP} bg-chip text-muted`}>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className="z-50 flex w-[min(420px,94vw)] flex-col gap-2 rounded-2xl border border-line bg-panel p-4 text-xs shadow-card"
        >
          <span className="font-semibold">▶ Runner — harness theo skill</span>
          <ul className="flex flex-col gap-1">
            {rows.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {details.map((line) => (
            <span key={line} className="font-semibold text-warn">
              {`⚠ ${line}`}
            </span>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// Connection and Jira sync in one chip: a dot (ok / connecting / disconnected) and a short text.
function SyncChip({ state, connected }: { state: BoardState | undefined; connected: boolean }) {
  const jira = (state?.jira ?? {}) as { syncing?: unknown; lastSync?: unknown; pending?: unknown; failed?: unknown };
  const syncing = jira.syncing === true;
  const lastDate = typeof jira.lastSync === 'string' || typeof jira.lastSync === 'number' ? new Date(jira.lastSync) : null;
  const lastSync = lastDate && !Number.isNaN(lastDate.getTime()) ? lastDate : null;
  const pending = typeof jira.pending === 'number' ? jira.pending : 0;
  const failed = typeof jira.failed === 'number' ? jira.failed : 0;

  // Grey, not amber, when Jira never synced: amber reads as a connection still in progress.
  // Before the first state the stream is still opening: say so, not "disconnected", on every page load.
  const connecting = !connected && !state;
  const dot = connecting ? 'bg-line-strong' : !connected ? 'bg-danger' : syncing ? 'bg-warn' : lastSync ? 'bg-ok' : 'bg-line-strong';
  const hhmm = lastSync ? `${String(lastSync.getHours()).padStart(2, '0')}:${String(lastSync.getMinutes()).padStart(2, '0')}` : '';
  const text = connecting
    ? 'Đang kết nối…'
    : !connected
      ? 'Mất kết nối — đang thử lại'
      : syncing
        ? 'Đang đồng bộ…'
        : lastSync
          ? `Đồng bộ ${hhmm}${pending > 0 ? ` · ${pending} chờ gửi` : ''}${failed > 0 ? ` · ${failed} lỗi` : ''}`
          : 'Chưa đồng bộ Jira';
  return (
    <span className={`${HEADER_CHIP} bg-chip text-muted`}>
      <span className={`inline-block h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
      {text}
    </span>
  );
}

// Tải lại sprint: asks the server to reload (or the Jira agent to sync), and answers with a toast, as the old board did.
function RefreshButton({ state }: { state: BoardState | undefined }) {
  const toast = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const jira = (state?.jira ?? {}) as { syncing?: unknown; pending?: unknown; syncError?: unknown };
  const syncing = jira.syncing === true;
  const syncError = typeof jira.syncError === 'string' ? jira.syncError : null;
  const pending = typeof jira.pending === 'number' ? jira.pending : 0;
  const busy = syncing || refreshing;

  // A finished Jira sync says so once, like the old board.
  const wasSyncing = useRef(syncing);
  useEffect(() => {
    if (wasSyncing.current && !syncing) toast(syncError ? `Đồng bộ lỗi: ${syncError}` : 'Đã đồng bộ sprint', { ok: !syncError });
    wasSyncing.current = syncing;
  }, [syncing, syncError, toast]);

  const click = async () => {
    if (busy) return;
    setRefreshing(true);
    let warn = '';
    try {
      const out = await track('Tải lại sprint', async () => {
        const body = await postJson<RefreshReply>('/api/refresh', {});
        if (!body.ok) return { ok: false, detail: body.reason || 'Không tải lại được sprint' };
        if (body.syncing && body.started === false) warn = 'Đang đồng bộ rồi, chờ xong nhé';
        return { ok: true, detail: body.syncing ? '' : 'Đã tải lại sprint' };
      });
      if (!out.ok) toast(out.detail || 'Không tải lại được sprint');
      else if (warn) toast(warn);
      else if (out.detail) toast(out.detail, { ok: true });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không tải lại được sprint');
    } finally {
      setRefreshing(false);
    }
  };

  const text = (syncing ? 'Đang đồng bộ…' : refreshing ? 'Đang tải…' : 'Tải lại sprint') + (pending ? ` (${pending})` : '');
  return (
    <button
      type="button"
      className={BTN_SECONDARY}
      disabled={busy}
      title={pending ? `${pending} log giờ chờ gửi` : 'Tải lại sprint từ Jira'}
      onClick={() => void click()}
    >
      <Refresh className="h-4 w-4 text-accent" />
      {text}
    </button>
  );
}

// The board header. The right group (connection, bell, Agents, Báo cáo, Tiến trình, refresh) stays on one row.
// It sticks inside its own background strip, so cards scrolling under the top gap do not show through.
export function Header({ state, connected }: { state: BoardState | undefined; connected: boolean }) {
  const { open } = useDialogActions();
  const runner = state?.runner?.enabled ? (state.runner as Runner) : null;
  const syncing = (state?.jira as { syncing?: unknown } | undefined)?.syncing === true;
  const headerRef = useRef<HTMLElement>(null);
  // The needs-you tray sticks below the header, so its offset follows the header's measured height.
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty('--header-h', `${el.offsetHeight}px`));
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--header-h');
    };
  }, []);
  return (
    <div className="sticky top-0 z-10 bg-bg pt-3">
      <header
        ref={headerRef}
        className="relative mx-5 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[20px] bg-panel px-5 py-3 shadow-card"
      >
        {syncing && (
          <span
            role="progressbar"
            aria-label="Đang đồng bộ"
            className="absolute inset-x-0 bottom-0 h-[3px] animate-pulse rounded-b-[20px] bg-accent"
          />
        )}
        <div className="flex flex-col">
          <h1 className="text-[17px] font-bold">Work Monitor</h1>
          <span className="text-[13px] text-muted" data-testid="sprint">
            {state ? sprintText(state.sprint) : '—'}
          </span>
        </div>
        {state && <WipChip wip={state.wip} />}
        {state?.blindReview && state.blindReview.total > 0 && (
          <span className={`${HEADER_CHIP} bg-chip text-muted`}>{`Review mù ${state.blindReview.blind}/${state.blindReview.total}`}</span>
        )}
        {state?.capacity && <CapacityBar cap={state.capacity} />}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {runner && <RunnerPill runner={runner} />}
          <SyncChip state={state} connected={connected} />
          <NotifyButton />
          {runner && (
            <button
              type="button"
              aria-label="Agents"
              className={BTN_SECONDARY}
              title="Agent: harness, model, bật/tắt"
              onClick={() => open({ kind: 'agents' })}
            >
              <Gear />
              <span className="hidden 2xl:inline">Agents</span>
            </button>
          )}
          <button
            type="button"
            aria-label="Báo cáo"
            className={BTN_SECONDARY}
            title="Copy báo cáo OE / giờ đã log / % vượt của sprint"
            onClick={() => open({ kind: 'report' })}
          >
            <Report />
            <span className="hidden 2xl:inline">Báo cáo</span>
          </button>
          <ActivityButton />
          <LogDayButton />
          <RefreshButton state={state} />
        </div>
      </header>
    </div>
  );
}
