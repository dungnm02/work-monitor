import type { BoardState } from '@work-monitor/shared';
import { useDialogActions } from '../app/dialog';
import { DaysOff } from '../features/days-off';
import { CapacityBar } from './CapacityBar';
import { sprintText } from './format';

type Runner = Extract<NonNullable<BoardState['runner']>, { enabled: true }>;
type HarnessInfo = { scoped?: boolean; summary?: string | null };

const BUTTON = 'rounded-md border border-line bg-panel px-3 py-1.5 text-xs hover:bg-chip disabled:cursor-not-allowed disabled:opacity-50';

function WipChip({ wip }: { wip: BoardState['wip'] }) {
  const tone = wip.over ? 'bg-danger text-on-accent' : wip.slots >= wip.limit ? 'bg-you' : 'bg-chip';
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>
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

// The board header. Report and Agents open their dialogs; the other buttons wait for G3.
export function Header({ state, connected }: { state: BoardState | undefined; connected: boolean }) {
  const { open } = useDialogActions();
  const runner = state?.runner?.enabled ? (state.runner as Runner) : null;
  return (
    <header className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-line bg-panel px-6 py-3.5">
      <h1 className="text-[15px] font-bold">Work Monitor</h1>
      <span className="text-sm text-muted" data-testid="sprint">
        {state ? sprintText(state.sprint) : '—'}
      </span>
      {state && <WipChip wip={state.wip} />}
      {state?.capacity && <CapacityBar cap={state.capacity} />}
      {state?.capacity && <DaysOff cap={state.capacity} />}
      {runner && <RunnerInfo runner={runner} />}
      <span className="flex-1" />
      <span className="inline-flex items-center gap-1.5 text-xs text-muted">
        <span className={`inline-block h-2 w-2 rounded-full ${connected ? 'bg-ok' : 'bg-danger'}`} aria-hidden="true" />
        {connected ? 'Đang kết nối' : 'Mất kết nối — đang thử lại'}
      </span>
      <button type="button" className={BUTTON} disabled title="Thông báo trình duyệt (bản sau)">
        🔔 Bật thông báo
      </button>
      {runner && (
        <button type="button" className={BUTTON} title="Agent: harness, model, bật/tắt" onClick={() => open({ kind: 'agents' })}>
          ⚙ Agents
        </button>
      )}
      <button
        type="button"
        className={BUTTON}
        title="Copy báo cáo OE / giờ đã log / % vượt của sprint"
        onClick={() => open({ kind: 'report' })}
      >
        📋 Báo cáo
      </button>
      <button type="button" className={BUTTON} disabled title="Lệnh đang chạy và kết quả gần đây (bản sau)">
        ✓ Tiến trình
      </button>
      <button type="button" className={BUTTON} disabled title="Tải lại sprint (bản sau)">
        ↻ Tải lại sprint
      </button>
    </header>
  );
}
