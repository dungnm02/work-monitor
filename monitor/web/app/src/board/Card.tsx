import type { Card as CardData } from '@work-monitor/shared';
import { memo } from 'react';
import { useDialogActions } from '../app/dialog';
import { CardActions } from '../features/run';
import { ContextRefresh, ContextStatus } from './ContextRefresh';
import { DocLinks } from './DocLinks';
import { ago, minutesSince, safeHttpUrl } from './format';
import { PhaseStrip } from './PhaseStrip';
import { TimeBadge } from './TimeBadge';

// Test hook: how often each card's body ran. Not read by the app.
export const renderCounts = new Map<string, number>();

const labelOf = (p: { label: string; to: string }) => `${p.label} → ${p.to === 'done' ? 'Done' : 'In Progress'}`;

function CardBody({ card }: { card: CardData }) {
  renderCounts.set(card.key, (renderCounts.get(card.key) ?? 0) + 1);
  const { open } = useDialogActions();
  const url = safeHttpUrl(card.url);
  const queued = card.queuedTransitions ?? [];
  const proposals = card.proposals ?? [];
  const keyEl = url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="font-mono text-xs font-medium text-muted hover:underline">
      {card.key}
    </a>
  ) : (
    <b className="font-mono text-xs font-medium text-muted">{card.key}</b>
  );
  return (
    <article data-key={card.key} className={`rounded-xl border bg-panel p-3 shadow-sm ${card.blocked ? 'border-danger' : 'border-line'}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {keyEl}
        {card.type === 'review' && <span className="rounded-full bg-[#F3E8FF] px-2 py-0.5 text-xs font-medium text-[#6B21A8]">Review</span>}
        {card.step && !card.stepLabel && <span className="rounded-full bg-chip px-2 py-0.5 text-xs font-medium">{card.step}</span>}
        {card.blocked && <span className="rounded-full bg-chip px-2 py-0.5 text-xs font-medium">⛔ Kẹt</span>}
        {card.urgent && <span className="rounded-full bg-chip px-2 py-0.5 text-xs font-medium">🔥 Xin quyền</span>}
        {card.time && <TimeBadge time={card.time} />}
      </div>
      <div className="my-1 font-medium leading-snug">{card.title}</div>
      <PhaseStrip card={card} />
      {card.stepLabel && <div className="mb-0.5 text-xs font-medium">{`Bước: ${card.stepLabel} (${card.step})`}</div>}
      {card.phaseHint && <div className="mb-1 text-xs font-semibold text-warn">{`⚠ ${card.phaseHint}`}</div>}
      {queued.length > 0 && (
        <div className="mb-1 text-xs font-semibold text-muted">{`⏳ Chờ đồng bộ: ${queued.map(labelOf).join(' · ')}`}</div>
      )}
      {proposals.length > 0 && (
        <div className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-accent">
          <span>{`🔄 Đề xuất Jira: ${proposals.map(labelOf).join(' · ')}`}</span>
          <button
            type="button"
            data-act="transition"
            onClick={() => open({ kind: 'transition', key: card.key })}
            className="rounded-md border border-line bg-panel px-2 py-0.5 font-semibold text-text hover:bg-chip"
          >
            Xem & xác nhận
          </button>
        </div>
      )}
      {card.silent && (
        <div className="mb-1 text-xs font-semibold text-danger">{`⚠ Có thể treo: ${minutesSince(card.lastOutputAt)} phút không có output`}</div>
      )}
      {card.stall && (
        <div className="mb-1 text-xs font-semibold text-danger">{`⚠ AI chạy ${card.stall.minutes} phút chưa có tin — vào terminal bấm Esc / Ctrl+C nếu treo`}</div>
      )}
      <DocLinks card={card} />
      <ContextStatus card={card} />
      {card.reason && (
        <div className="flex justify-between gap-1.5 text-xs text-muted">
          <span>{card.reason}</span>
        </div>
      )}
      <div className="flex justify-between gap-1.5 text-xs text-muted">
        <span>{card.repo || card.skill || ''}</span>
        <span>{ago(card.since)}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 border-t border-chip pt-2">
        <CardActions card={card} />
        <ContextRefresh card={card} />
        <button
          type="button"
          title="Log giờ làm vào Jira"
          onClick={() => open({ kind: 'worklog', key: card.key })}
          className="inline-flex min-h-8 items-center rounded-md px-2 text-xs text-muted hover:bg-chip"
        >
          ⏱ Giờ
        </button>
      </div>
    </article>
  );
}

// Memoised by card object: Board hands over the same object while the card's content is unchanged.
export const Card = memo(CardBody);
