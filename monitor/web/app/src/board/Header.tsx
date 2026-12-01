import type { BoardState } from '@work-monitor/shared';
import { useEffect, useRef, useState } from 'react';
import { postJson } from '../api/client';
import { useDialogActions } from '../app/dialog';
import { Gear, Refresh, Report } from '../app/icons';
import { useToast } from '../app/toast';
import { BTN_PRIMARY, BTN_SECONDARY, PILL } from '../app/ui';
import { ActivityButton } from '../features/activity';
import { track } from '../features/activity/store';
import { NotifyButton } from '../features/notify';
import { CapacityBar } from './CapacityBar';
import { sprintText } from './format';

type Runner = Extract<NonNullable<BoardState['runner']>, { enabled: true }>;
type HarnessInfo = { scoped?: boolean; summary?: string | null };
type RefreshReply = { ok?: boolean; reason?: string; syncing?: boolean; started?: boolean };

// Header buttons: the "Soft" secondary button (36 px high).
export const HEADER_BUTTON = BTN_SECONDARY;

function WipChip({ wip }: { wip: BoardState['wip'] }) {
  const tone = wip.over ? 'bg-danger text-on-accent' : wip.slots >= wip.limit ? 'bg-you text-you-line' : 'bg-chip text-text';
  return (
    <span className={`${PILL} ${tone}`}>
      {`Slot ${wip.slots}/${wip.limit} · Review ${wip.reviews}/${wip.reviewLimit}${wip.over ? ' — VƯỢT GIỚI HẠN' : ''}`}
    </span>
  );
}

// Which harness cannot restrict its own permissions gets a warning mark and a tooltip (as on the old board).
function RunnerInfo({ runner }: { runner: Runner }) {
  const info = (runner.harnessInfo ?? {}) as Record<string, HarnessInfo | undefined>;
  const unscoped = [runner.harness, runner.reviewHarness].filter((h): h is string => !!h && !!info[h] && !info[h]?.scoped);
  const mark = (h: string | null | undefined) => (h && unscoped.includes(h) ? ' ⚠️' : '');
  const title = unscoped
    .map((h) => `${h}: quyền do harness tự quyết — ${info[h]?.summary || 'chưa khai báo (monitor/AGENT-SETUP.md bước 5b)'}`)
    .join('\n');
  return (
    <span className="text-xs text-muted" title={title}>
      {`▶ Runner: ${runner.harness}${mark(runner.harness)} · review: ${runner.reviewHarness}${mark(runner.reviewHarness)}`}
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
      className={BTN_PRIMARY}
      disabled={busy}
      title={pending ? `${pending} log giờ chờ gửi` : 'Tải lại sprint từ Jira'}
      onClick={() => void click()}
    >
      <Refresh />
      {text}
    </button>
  );
}

// The board header. The right group (connection, bell, Agents, Báo cáo, Tiến trình, refresh) stays on one row.
export function Header({ state, connected }: { state: BoardState | undefined; connected: boolean }) {
  const { open } = useDialogActions();
  const runner = state?.runner?.enabled ? (state.runner as Runner) : null;
  return (
    <header className="sticky top-3 z-10 mx-5 mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[20px] bg-panel px-5 py-3 shadow-card">
      <div className="flex flex-col">
        <h1 className="text-[17px] font-bold">Work Monitor</h1>
        <span className="text-[13px] text-muted" data-testid="sprint">
          {state ? sprintText(state.sprint) : '—'}
        </span>
      </div>
      {state && <WipChip wip={state.wip} />}
      {state?.capacity && <CapacityBar cap={state.capacity} />}
      {runner && <RunnerInfo runner={runner} />}
      <div className="ml-auto flex flex-wrap items-center gap-2.5">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-muted">
          <span className={`inline-block h-2 w-2 rounded-full ${connected ? 'bg-ok' : 'bg-danger'}`} aria-hidden="true" />
          {connected ? 'Đang kết nối' : 'Mất kết nối — đang thử lại'}
        </span>
        <NotifyButton />
        {runner && (
          <button type="button" className={BTN_SECONDARY} title="Agent: harness, model, bật/tắt" onClick={() => open({ kind: 'agents' })}>
            <Gear />
            Agents
          </button>
        )}
        <button
          type="button"
          className={BTN_SECONDARY}
          title="Copy báo cáo OE / giờ đã log / % vượt của sprint"
          onClick={() => open({ kind: 'report' })}
        >
          <Report />
          Báo cáo
        </button>
        <ActivityButton />
        <RefreshButton state={state} />
      </div>
    </header>
  );
}
