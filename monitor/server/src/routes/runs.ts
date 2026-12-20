// Agent runs: start one for a card, cancel it, and open its worktree in the editor.
import { canMove, WIP_COLUMNS, type Card } from '../board/board.ts';
import { descriptionCheck } from '../board/missing.ts';
import { ACTIONS, reviewTarget } from '../runner/actions.ts';
import { reviewRunWarnings } from '../monitor.ts';
import { KeyBody, RunBody } from '../../../shared/src/api.ts';
import { postRoute, send, type Route } from '../http/router.ts';

const NOTE_MAX = 4000;

// What a Review run reviews: a review card its own kind (peer); a task card its writer's output (self).
function reviewOf(card: Card) {
  return card.type === 'review' ? { target: card.reviewKind, mode: 'peer' as const } : { target: reviewTarget(card), mode: 'self' as const };
}

export const runRoutes: Route[] = [
  postRoute('/api/run', RunBody, async ({ res, monitor }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Chưa cấu hình RUNNER_REPO trong monitor/.env' });
    const board = monitor.state();
    const card = board.cards.find((c) => c.key === body.key);
    if (!card) return send(res, 404, { ok: false, reason: `Không có thẻ ${body.key}` });
    if (!card.actions?.includes(body.action)) return send(res, 400, { ok: false, reason: `Thẻ ${card.key} không chạy được hành động ${body.action}` });
    // Description check first: before the WIP guard and before any git call in start() (docs/13 §3).
    const note = (body.note ?? '').slice(0, NOTE_MAX);
    const review: { target?: string | null; mode?: string } = body.action === 'review' ? reviewOf(card) : {};
    const check = descriptionCheck(card, { id: body.action, label: ACTIONS[body.action]?.label ?? body.action, target: review.target, mode: review.mode });
    if (check.blocks.length) return send(res, 400, { ok: false, reason: check.blocks.join(' · ') });
    // A peer review reads its PR link (code) or its Confluence design page (design), and the linked implement task (docs/13 §5).
    const peer = review.mode === 'peer' ? monitor.reviewInputs(card.key) : null;
    const warnings = reviewRunWarnings(card, peer, check.warnings);
    if (!WIP_COLUMNS.has(card.column)) {
      const checkMove = canMove(board, card.key, 'ai');
      if (!checkMove.ok) return send(res, 409, checkMove);
    }
    const info = await agent.runner.start({
      key: card.key, title: card.title, action: body.action, note, session: body.session === 'new' ? 'new' : 'continue', ...review, branch: body.branch, warnings,
      ...(peer ? { pr: peer.pr, review: { what: peer.what, why: peer.why }, implement: peer.implement, designUrl: peer.design } : {}),
    });
    return send(res, 200, { ok: true, ...info, warnings });
  }),
  postRoute('/api/open-editor', KeyBody, ({ res, monitor }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    return send(res, 200, { ok: true, ...agent.runner.openEditor(body.key) });
  }),
  postRoute('/api/cancel', KeyBody, ({ res, monitor }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    agent.runner.cancel(body.key);
    return send(res, 200, { ok: true });
  }),
];
