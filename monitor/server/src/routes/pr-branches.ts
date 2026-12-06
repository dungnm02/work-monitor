// Branch suggestions for a review card and the PR a code review reads (docs/13 §5.1): its implement key comes from
// the relates-to link, the branch list from origin, the PR from the CodeHost.
import { branchCandidates } from '../agents/pr-branch.ts';
import { getRoute, send, type Route } from '../http/router.ts';

export const prBranchRoutes: Route[] = [
  // What the run dialog shows for a code review card: number, title and head of its PR; a gh error comes back as text.
  getRoute('/api/review-pr', async ({ res, url, monitor }) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    const key = url.searchParams.get('key') || '';
    const card = monitor.cardFor(key);
    if (!card) return send(res, 404, { ok: false, reason: `Không có thẻ ${key}` });
    if (card.type !== 'review' || card.reviewKind !== 'code') return send(res, 400, { ok: false, reason: `Thẻ ${key} không phải thẻ review code` });
    if (!monitor.codeHost.capabilities.pullRequests) return send(res, 400, { ok: false, reason: 'Chưa cấu hình CODE_HOST=gh' });
    if (!card.pr) return send(res, 200, { ok: true, pr: null, error: 'Thẻ review chưa có link PR' });
    try {
      const pr = await monitor.codeHost.pullRequest(card.pr);
      return send(res, 200, { ok: true, pr: { number: pr.number, title: pr.title, head: pr.head, headSha: pr.headSha ?? null, url: pr.url }, error: null });
    } catch (e) {
      return send(res, 200, { ok: true, pr: null, error: e instanceof Error ? e.message : String(e) });
    }
  }),
  getRoute('/api/pr-branches', async ({ res, url, monitor }) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    const key = url.searchParams.get('key') || '';
    const card = monitor.cardFor(key);
    if (!card) return send(res, 404, { ok: false, reason: `Không có thẻ ${key}` });
    if (card.type !== 'review') return send(res, 400, { ok: false, reason: `Thẻ ${key} không phải thẻ review` });
    const implKey = card.implementKey || null;
    if (!implKey) {
      return send(res, 200, { ok: true, key: null, branches: [], error: null, reason: 'Thẻ review chưa có liên kết relates to tới task implement' });
    }
    return send(res, 200, { ok: true, key: implKey, ...(await branchCandidates(monitor.codeHost, implKey)) });
  }),
];
