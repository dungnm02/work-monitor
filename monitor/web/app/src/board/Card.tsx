import type { Card as CardData } from '@work-monitor/shared';
import { memo } from 'react';
import { useDialogActions } from '../app/dialog';
import { Clock } from '../app/icons';
import { CARD_GHOST, CHIP } from '../app/ui';
import { CardActions } from '../features/run';
import { ContextStatus } from './ContextRefresh';
import { DocLinks } from './DocLinks';
import { ago, minutesSince, safeHttpUrl } from './format';
import { MissingChip, missingOf } from './MissingFields';
import { PhaseStrip } from './PhaseStrip';
import { TimeBadge } from './TimeBadge';

// Test hook: how often each card's body ran. Not read by the app.
export const renderCounts = new Map<string, number>();

// The board card shows this many doc chips; the rest sit behind a "+N tài liệu" chip (the drawer lists them all).
const DOC_CHIPS_ON_CARD = 3;

const labelOf = (p: { label: string; to: string }) => `${p.label} → ${p.to === 'done' ? 'Done' : 'In Progress'}`;

// The status lines of a card: step, warnings, running state, queued and proposed transitions, fetch error.
// The board card and the drawer's overview both render it, so the warnings show in both.
export function CardStatus({ card }: { card: CardData }) {
  const { open } = useDialogActions();
  const queued = card.queuedTransitions ?? [];
  const proposals = card.proposals ?? [];
  return (
    <>
      {card.running ? (
        <div className="flex items-center gap-2.5 rounded-xl bg-ai px-3 py-2 text-xs font-medium text-ai-line">
          <span className="h-2.5 w-2.5 flex-none animate-pulse rounded-full bg-ai-line" aria-hidden="true" />
          {`Agent đang chạy${card.stepLabel ? ` · ${card.stepLabel}` : ''}`}
        </div>
      ) : (
        card.stepLabel && <div className="text-xs font-medium">{`Bước: ${card.stepLabel} (${card.step})`}</div>
      )}
      {card.phaseHint && <div className="text-xs font-semibold text-warn">{`⚠ ${card.phaseHint}`}</div>}
      {queued.length > 0 && <div className="text-xs font-semibold text-muted">{`⏳ Chờ đồng bộ: ${queued.map(labelOf).join(' · ')}`}</div>}
      {proposals.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-accent">
          <span>{`🔄 Đề xuất Jira: ${proposals.map(labelOf).join(' · ')}`}</span>
          <button
            type="button"
            data-act="transition"
            onClick={() => open({ kind: 'transition', key: card.key })}
            className={`${CHIP} bg-chip text-text hover:brightness-95`}
          >
            Xem & xác nhận
          </button>
        </div>
      )}
      {card.silent && (
        <div className="text-xs font-semibold text-danger">{`⚠ Có thể treo: ${minutesSince(card.lastOutputAt)} phút không có output`}</div>
      )}
      {card.stall && (
        <div className="text-xs font-semibold text-danger">{`⚠ AI chạy ${card.stall.minutes} phút chưa có tin — vào terminal bấm Esc / Ctrl+C nếu treo`}</div>
      )}
      <ContextStatus card={card} />
    </>
  );
}

function CardBody({ card }: { card: CardData }) {
  renderCounts.set(card.key, (renderCounts.get(card.key) ?? 0) + 1);
  const { open } = useDialogActions();
  const url = safeHttpUrl(card.url);
  const keyEl = url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-muted hover:underline">
      {card.key}
    </a>
  ) : (
    <b className="text-xs font-semibold text-muted">{card.key}</b>
  );
  // Reason (or repo / skill) and age share one row; nothing when both are empty.
  const meta = [card.reason, card.repo || card.skill].filter(Boolean).join(' · ');
  const age = ago(card.since);
  return (
    <article
      data-key={card.key}
      className={`flex flex-col gap-2 rounded-[18px] border bg-panel p-4 shadow-card ${card.blocked ? 'border-danger' : 'border-transparent dark:border-line'}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {keyEl}
        {card.type === 'review' && (
          <span className={`${CHIP} bg-others text-others-ink`}>{card.reviewKind ? `Review ${card.reviewKind}` : 'Review'}</span>
        )}
        {card.step && !card.stepLabel && <span className={`${CHIP} bg-chip`}>{card.step}</span>}
        {card.blocked && <span className={`${CHIP} bg-chip`}>⛔ Kẹt</span>}
        {card.urgent && <span className={`${CHIP} bg-chip`}>🔥 Xin quyền</span>}
        <MissingChip missing={missingOf(card)} />
        {card.time && <TimeBadge time={card.time} />}
      </div>
      <button
        type="button"
        onClick={() => open({ kind: 'card', key: card.key })}
        className="block w-full text-left text-[15px] font-bold leading-snug hover:underline"
      >
        {card.title}
      </button>
      <PhaseStrip card={card} />
      <CardStatus card={card} />
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <CardActions card={card} editor={false} />
        <button type="button" title="Log giờ làm vào Jira" onClick={() => open({ kind: 'worklog', key: card.key })} className={CARD_GHOST}>
          <Clock />
          Giờ
        </button>
      </div>
      <DocLinks card={card} limit={DOC_CHIPS_ON_CARD} />
      {(meta || age) && (
        <div className="flex justify-between gap-2 text-xs text-muted">
          <span>{meta}</span>
          <span className="flex-none">{age}</span>
        </div>
      )}
    </article>
  );
}

// Memoised by card object: Board hands over the same object while the card's content is unchanged.
export const Card = memo(CardBody);
