// Branch suggestions for a review card: its implement key comes from the title, then origin's branch names.
import { branchCandidates, implementKey } from '../agents/pr-branch.ts';
import { getRoute, send, type Route } from '../http/router.ts';

export const prBranchRoutes: Route[] = [
  getRoute('/api/pr-branches', async ({ res, url, monitor }) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    const key = url.searchParams.get('key') || '';
    const card = monitor.cardFor(key);
    if (!card) return send(res, 404, { ok: false, reason: `Không có thẻ ${key}` });
    if (card.type !== 'review') return send(res, 400, { ok: false, reason: `Thẻ ${key} không phải thẻ review` });
    const implKey = implementKey(card.title, card.key);
    return send(res, 200, { ok: true, key: implKey, ...(await branchCandidates(monitor.vcs, agent.config.repo, implKey)) });
  }),
];
