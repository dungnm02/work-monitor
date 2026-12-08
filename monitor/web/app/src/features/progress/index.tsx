import type { BoardState, Card, LastRun, RunProgress as RunProgressData, RunStep } from '@work-monitor/shared';
import { useEffect, useState } from 'react';
import { type DialogProps, useDialogActions } from '../../app/dialog';
import { Check, Clock, Close, Log, Stop, Warning } from '../../app/icons';
import { minutesSince } from '../../board/format';
import { useBoardCard } from '../card/useBoardCard';
import { jsonEqual, useBoardSelect } from '../run/boardSelect';

// The runner's action id -> its label; an action the server does not list keeps its id.
const runnerActions = (state: BoardState) => (state.runner?.enabled ? state.runner.actions : undefined);
function useActionLabel(): (id: string) => string {
  const actions = useBoardSelect(runnerActions, jsonEqual);
  return (id) => actions?.find((a) => a.id === id)?.label ?? id;
}

// m:ss, the same clock the activity panel counts a run with.
function mmss(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function useElapsedMs(since: string): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const start = Date.parse(since);
  return Number.isFinite(start) ? Math.max(0, now - start) : 0;
}

// Ticks on its own: the memoised card around it does not re-render every second.
function Elapsed({ since, className }: { since: string; className?: string }) {
  return <span className={className}>{mmss(useElapsedMs(since))}</span>;
}

function typicalMinutes(ms: number): number {
  return Math.max(1, Math.round(ms / 60000));
}

function clockOf(ts: string): string | null {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return null;
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function lastStepOf(progress: RunProgressData): RunStep | null {
  let best: RunStep | null = null;
  for (const step of progress.steps) {
    if (!best || step.step >= best.step) best = step;
  }
  return best;
}

function useEstimatePct(progress: RunProgressData): number {
  const elapsed = useElapsedMs(progress.startedAt);
  if (!progress.typicalMs || progress.typicalMs <= 0) return 0;
  return Math.min(95, Math.round((elapsed / progress.typicalMs) * 100));
}

function EstimateBar({ pct }: { pct: number }) {
  return (
    <div
      role="progressbar"
      aria-label="Tiến độ agent"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      className="mt-2 h-2 rounded-full border border-dashed border-ai-line p-px"
    >
      <div className="h-full rounded-full bg-ai-line" style={{ width: `${pct}%` }} />
    </div>
  );
}

// One segment per step: reached steps filled, the current one striped and moving, the rest on the track colour.
function StepBar({ of, current }: { of: number; current: number }) {
  return (
    <div
      role="progressbar"
      aria-label="Tiến độ agent"
      aria-valuemin={1}
      aria-valuemax={of}
      aria-valuenow={current}
      aria-valuetext={`Bước ${current}/${of}`}
      className="mt-2 flex gap-1"
    >
      {Array.from({ length: of }, (_, i) => {
        const step = i + 1;
        const tone = step === current ? 'bg-ai-line wm-now' : step < current ? 'bg-ai-line' : 'bg-ai-track';
        return <span key={step} className={`h-1.5 flex-1 rounded-full ${tone}`} />;
      })}
    </div>
  );
}

function EstimateProgress({ progress, action }: { progress: RunProgressData; action: string }) {
  const pct = useEstimatePct(progress);
  return (
    <div className="rounded-xl bg-ai px-3 py-2 text-xs font-medium text-ai-line">
      <div className="flex items-center gap-2.5">
        <span className="h-2.5 w-2.5 flex-none animate-pulse rounded-full bg-ai-line" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">
          {`${action ? `${action} · ` : ''}ước chừng ${pct}% · thường mất ~${typicalMinutes(progress.typicalMs ?? 0)} phút`}
        </span>
      </div>
      <EstimateBar pct={pct} />
    </div>
  );
}

// The running block of a card: the last step and a bar of every step, or a time estimate, or the plain line.
// card.silent turns it amber: the run has written nothing for a while and may be stuck.
export function RunProgress({ card }: { card: Card }) {
  const label = useActionLabel();
  const progress = card.progress;
  const plain = `Agent đang chạy${card.stepLabel ? ` · ${card.stepLabel}` : ''}`;
  if (!progress) {
    return (
      <div className="flex items-center gap-2.5 rounded-xl bg-ai px-3 py-2 text-xs font-medium text-ai-line">
        <span className="h-2.5 w-2.5 flex-none animate-pulse rounded-full bg-ai-line" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{plain}</span>
      </div>
    );
  }
  const action = label(progress.action);
  if (card.silent) {
    const last = lastStepOf(progress);
    const minutes = minutesSince(card.lastOutputAt ?? progress.startedAt);
    const text = last
      ? `Bước ${last.step}/${last.of} đứng yên ${minutes} phút · có thể đang treo`
      : `${minutes} phút không có output · có thể đang treo`;
    return (
      <div className="flex items-center gap-2.5 rounded-xl bg-you px-3 py-2 text-xs font-semibold text-you-line">
        <Warning className="h-4 w-4" />
        <span>{text}</span>
      </div>
    );
  }
  if (progress.steps.length > 0) {
    const last = lastStepOf(progress);
    if (last) {
      return (
        <div className="rounded-xl bg-ai px-3 py-2 text-xs font-medium text-ai-line">
          <div className="flex items-center gap-2.5">
            <span className="h-2.5 w-2.5 flex-none animate-pulse rounded-full bg-ai-line" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{`${action} · Bước ${last.step}/${last.of} · ${last.label}`}</span>
            <Elapsed since={progress.startedAt} className="flex-none tabular-nums" />
          </div>
          <StepBar of={last.of} current={last.step} />
        </div>
      );
    }
  }
  if (progress.typicalMs) return <EstimateProgress progress={progress} action={action} />;
  return (
    <div className="flex items-center gap-2.5 rounded-xl bg-ai px-3 py-2 text-xs font-medium text-ai-line">
      <span className="h-2.5 w-2.5 flex-none animate-pulse rounded-full bg-ai-line" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{plain}</span>
      <Elapsed since={progress.startedAt} className="flex-none tabular-nums" />
    </div>
  );
}

// A failed newest run leaves one line on the card; the drawer's Tiến độ tab carries the full reason and the hint.
export function RunFailure({ card }: { card: Card }) {
  const run = card.lastRun;
  if (card.running || !run || run.outcome !== 'failed') return null;
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-danger-soft px-3 py-2 text-xs font-semibold text-danger">
      <div className="flex min-w-0 items-center gap-2">
        <Close className="h-4 w-4" />
        <span className="truncate" title={run.reason ?? 'Agent lỗi'}>
          {run.reason ?? 'Agent lỗi'}
        </span>
      </div>
      {run.hint && <p className="pl-6 font-medium text-muted">{run.hint}</p>}
    </div>
  );
}

function StepRow({ step, next, current }: { step: RunStep; next: RunStep | undefined; current: boolean }) {
  const start = Date.parse(step.at);
  const end = next ? Date.parse(next.at) : Number.NaN;
  const took = Number.isFinite(start) && Number.isFinite(end) ? mmss(end - start) : '';
  return (
    <li className="flex items-center gap-2 text-sm">
      {current ? (
        <span className="h-2.5 w-2.5 flex-none animate-pulse rounded-full bg-ai-line" aria-hidden="true" />
      ) : (
        <Check className="h-4 w-4 flex-none text-ok" />
      )}
      <span className="min-w-0 flex-1 truncate">{step.label}</span>
      <span className="flex-none text-xs tabular-nums text-muted">
        {current ? (
          <>
            <Elapsed since={step.at} />…
          </>
        ) : (
          took
        )}
      </span>
    </li>
  );
}

function RunningPanel({ card, progress }: { card: Card; progress: RunProgressData }) {
  const label = useActionLabel();
  const last = lastStepOf(progress);
  const clock = clockOf(progress.startedAt);
  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-[17px] font-bold">{`${label(progress.action)} · ${card.key}`}</h2>
          <p className="text-xs text-muted">
            {progress.harness && `${progress.harness} · `}
            {clock && `bắt đầu ${clock} · `}
            đã chạy <Elapsed since={progress.startedAt} />
            {progress.typicalMs ? ` · thường mất ~${typicalMinutes(progress.typicalMs)} phút` : ''}
          </p>
        </div>
        {last && <div className="flex-none text-2xl font-bold tabular-nums text-ai-line">{`${last.step}/${last.of}`}</div>}
      </header>
      {progress.steps.length > 0 ? (
        <div className="flex flex-col gap-2">
          <ol className="flex flex-col gap-2">
            {progress.steps.map((step, i) => (
              <StepRow key={step.step} step={step} next={progress.steps[i + 1]} current={i === progress.steps.length - 1} />
            ))}
          </ol>
          {last && last.of > last.step && <p className="text-xs text-muted">{`Còn ${last.of - last.step} bước`}</p>}
        </div>
      ) : (
        <EstimateProgress progress={progress} action="" />
      )}
    </section>
  );
}

function durationOf(run: LastRun): string | null {
  if (!run.startedAt) return null;
  const start = Date.parse(run.startedAt);
  const end = Date.parse(run.endedAt);
  return Number.isFinite(start) && Number.isFinite(end) ? mmss(end - start) : null;
}

function FinishedPanel({ run }: { run: LastRun }) {
  if (run.outcome === 'failed') {
    return (
      <section className="flex flex-col gap-2">
        <span className="inline-flex w-fit items-center gap-1.5 rounded-lg bg-danger-soft px-2.5 py-1 text-xs font-bold text-danger">
          <Close className="h-3.5 w-3.5" />
          Lỗi
        </span>
        <p className="text-sm font-bold">{run.reason ?? 'Agent lỗi'}</p>
        {run.hint && <p className="text-sm text-muted">{run.hint}</p>}
      </section>
    );
  }
  if (run.outcome === 'done') {
    const meta = [run.harness, run.steps ? `${run.steps.step}/${run.steps.of} bước` : null, durationOf(run)].filter(Boolean).join(' · ');
    return (
      <section className="flex flex-col gap-2">
        <span className="inline-flex w-fit items-center gap-1.5 rounded-lg bg-done px-2.5 py-1 text-xs font-bold text-done-ink">
          <Check className="h-3.5 w-3.5" />
          Xong
        </span>
        {meta && <p className="text-xs text-muted">{meta}</p>}
        {run.output && <p className="whitespace-pre-wrap text-sm">{run.output}</p>}
        {run.next && <p className="text-sm font-semibold">{`Bước tiếp theo: ${run.next}`}</p>}
      </section>
    );
  }
  if (run.outcome === 'canceled') {
    return (
      <span className="inline-flex w-fit items-center gap-1.5 rounded-lg bg-chip px-2.5 py-1 text-xs font-bold text-muted">
        <Stop className="h-3.5 w-3.5" />
        Đã dừng
      </span>
    );
  }
  return (
    <p className="flex items-center gap-2 text-sm font-semibold">
      <Warning className="h-4 w-4" />
      {run.outcome}
    </p>
  );
}

// The drawer's Tiến độ tab: the live run (steps and their times) or the newest run-end, and the raw log behind a link.
export function ProgressDialog({ request }: DialogProps<'progress'>) {
  const { key } = request;
  const card = useBoardCard(key);
  const { open } = useDialogActions();
  return (
    <div className="flex flex-col gap-4 p-5">
      {card?.running && card.progress ? (
        <RunningPanel card={card} progress={card.progress} />
      ) : card?.running ? (
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span className="h-2.5 w-2.5 flex-none animate-pulse rounded-full bg-ai-line" aria-hidden="true" />
          Agent đang chạy
        </p>
      ) : card?.lastRun ? (
        <FinishedPanel run={card.lastRun} />
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Clock className="h-4 w-4" />
          Chưa có lượt chạy nào
        </p>
      )}
      {card?.hasLog && (
        <button
          type="button"
          onClick={() => open({ kind: 'log', key })}
          className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-accent hover:underline"
        >
          <Log className="h-4 w-4" />
          Log thô
        </button>
      )}
    </div>
  );
}
