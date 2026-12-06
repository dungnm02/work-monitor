// Task context (the Jira pages of a card): ask for a fresh copy.
import { KEY_RE } from '../runner/actions.ts';
import { ContextRefreshBody, KEY_REASON } from '../../../shared/src/api.ts';
import { postRoute, send, type Route } from '../http/router.ts';

export const contextRoutes: Route[] = [
  postRoute('/api/context/refresh', ContextRefreshBody, ({ res, monitor }, body) => {
    const { key } = body;
    if (!KEY_RE.test(key)) return send(res, 400, { ok: false, reason: KEY_REASON });
    if (!monitor.contextQueue) return send(res, 400, { ok: false, reason: 'Adapter Jira không hỗ trợ lấy tài liệu' });
    if (!monitor.cardFor(key)) return send(res, 400, { ok: false, reason: `Không có thẻ ${key}` });
    // Forced: a failed key is fetched again. A key already queued or running is not queued twice.
    return send(res, 200, { ok: true, queued: monitor.contextQueue.enqueue(key, { force: true }) });
  }),
];
