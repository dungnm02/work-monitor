import type { BoardState, Card } from '@work-monitor/shared';
import { jsonEqual, useBoardSelect } from '../run/boardSelect';

// The card with this key in the live board state; undefined once it has left the board.
export function useBoardCard(key: string): Card | undefined {
  return useBoardSelect<Card | undefined>((state: BoardState) => state.cards.find((c) => c.key === key), jsonEqual);
}
