// The board's HTTP server: Host check, POST origin and token check, then the route table.
import http from 'node:http';
import type { Config } from '../config.ts';
import type { Monitor } from '../monitor.ts';
import { agentRoutes } from '../routes/agents.ts';
import { contextRoutes } from '../routes/context.ts';
import { daysOffRoutes } from '../routes/days-off.ts';
import { docsRoutes } from '../routes/docs.ts';
import { jiraRoutes } from '../routes/jira.ts';
import { prBranchRoutes } from '../routes/pr-branches.ts';
import { reportRoutes } from '../routes/report.ts';
import { reviewRoutes } from '../routes/review.ts';
import { runRoutes } from '../routes/runs.ts';
import { stateRoutes } from '../routes/state.ts';
import { tourRoutes } from '../routes/tour.ts';
import { readBody } from './body.ts';
import { allowedOrigins, isAllowedHost, isAllowedPost } from './security.ts';
import { staticRoutes } from './static.ts';
import { findRoute, messageOf, send, type Route } from './router.ts';

const routes: Route[] = [
  ...staticRoutes,
  ...stateRoutes,
  ...reportRoutes,
  ...docsRoutes,
  ...tourRoutes,
  ...agentRoutes,
  ...prBranchRoutes,
  ...reviewRoutes,
  ...contextRoutes,
  ...daysOffRoutes,
  ...jiraRoutes,
  ...runRoutes,
];

export function createApp(config: Config, monitor: Monitor, token: string): http.Server {
  const origins = allowedOrigins(config.port);
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!isAllowedHost(req.headers, origins)) return send(res, 403, { ok: false, reason: 'Forbidden' });
    try {
      const isPost = req.method === 'POST';
      if (isPost && !isAllowedPost(req.headers, origins, token)) return send(res, 403, { ok: false, reason: 'Forbidden' });
      const body = isPost ? await readBody(req) : undefined;
      const route = findRoute(routes, req.method, url.pathname);
      if (!route) return send(res, 404, { error: 'not found' });
      await route.run({ req, res, url, body, monitor, config, token });
    } catch (e) {
      send(res, 400, { ok: false, reason: messageOf(e) });
    }
  });
}
