import type { Card } from '@work-monitor/shared';
import { type DialogProps, type DialogRequest, useDialogActions } from '../../app/dialog';
import { Clock } from '../../app/icons';
import { CARD_GHOST } from '../../app/ui';
import { CardStatus, WaitingChip } from '../../board/Card';
import { ContextRefresh } from '../../board/ContextRefresh';
import { DocLinks } from '../../board/DocLinks';
import { ago, safeHttpUrl } from '../../board/format';
import { MissingList, missingOf } from '../../board/MissingFields';
import { PhaseStrip } from '../../board/PhaseStrip';
import { TimeBadge } from '../../board/TimeBadge';
import { CardActions } from '../run';
import { useBoardCard } from './useBoardCard';

// The "Tổng quan" tab of the card drawer: the card's overview and its actions; the other tabs open the rest.
export function CardDialog({ request }: DialogProps<'card'>) {
  const card = useBoardCard(request.key);
  const { open } = useDialogActions();
  if (!card) return <p className="p-5 text-muted">Thẻ này không còn trên board.</p>;
  return <CardOverview card={card} open={open} />;
}

function CardOverview({ card, open }: { card: Card; open: (request: DialogRequest) => void }) {
  const { key } = card;
  const url = safeHttpUrl(card.url);
  return (
    <div className="flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-center gap-1.5">
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-muted hover:underline">
            {key}
          </a>
        ) : (
          <b className="text-xs font-semibold text-muted">{key}</b>
        )}
        {card.time && <TimeBadge time={card.time} />}
        {card.waiting && <WaitingChip waiting={card.waiting} />}
      </div>
      <PhaseStrip card={card} />
      <CardStatus card={card} />
      <div className="flex flex-wrap items-center gap-2">
        <CardActions card={card} />
        <ContextRefresh card={card} />
        <button type="button" title="Log giờ làm vào Jira" onClick={() => open({ kind: 'worklog', key })} className={CARD_GHOST}>
          <Clock />
          Giờ
        </button>
      </div>
      <MissingList missing={missingOf(card)} />
      <DocLinks card={card} />
      <div className="flex justify-between gap-1.5 text-xs text-muted">
        <span>{card.reason}</span>
        <span>{ago(card.since)}</span>
      </div>
    </div>
  );
}
