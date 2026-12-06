import type { BoardState, Card, ContextRefreshBody } from '@work-monitor/shared';
import { CARD_GHOST } from '../app/ui';
import { postTracked } from '../features/activity/store';
import { useBoardSelect } from '../features/run/boardSelect';
import { ago } from './format';

const hasContext = (state: BoardState): boolean => state.jira?.context === true;

// ↻ Tài liệu: fetch the card's Jira description, comments and Confluence pages again. Shown only when the adapter can
// fetch context. Reads the card's data from props; the live flag comes from the board state, like CardActions.
export function ContextRefresh({ card }: { card: Card }) {
  const enabled = useBoardSelect(hasContext, (a, b) => a === b);
  if (!enabled) return null;
  return (
    <button
      type="button"
      title="Lấy lại mô tả, comment và trang Confluence"
      disabled={card.context?.status === 'fetching'}
      onClick={() =>
        void postTracked(
          `Lấy tài liệu · ${card.key}`,
          '/api/context/refresh',
          { key: card.key } satisfies ContextRefreshBody,
          'Không lấy được tài liệu',
        )
      }
      className={CARD_GHOST}
      aria-label="↻ Tài liệu"
    >
      <span aria-hidden="true" className="mr-1">
        ↻
      </span>
      Tài liệu
    </button>
  );
}

// The fetch status of the card's context, under its docs: ⏳ while fetching, ⚠ with the reason after a failed fetch.
export function ContextStatus({ card }: { card: Card }) {
  const context = card.context;
  if (context?.status === 'fetching') return <div className="text-xs font-semibold text-muted">⏳ Đang lấy tài liệu</div>;
  if (context?.status !== 'error') return null;
  const reason = context.error ? `: ${context.error}` : '';
  const kept = context.fetchedAt ? ` (đang dùng bản ${ago(context.fetchedAt)} trước)` : '';
  return <div className="text-xs font-semibold text-danger">{`⚠ Không lấy được tài liệu${reason}${kept}`}</div>;
}
