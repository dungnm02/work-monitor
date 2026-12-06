// The board state as JSON, and the SSE stream that pushes it on every change.
import { openStream } from '../http/sse.ts';
import { getRoute, send, type Route } from '../http/router.ts';

export const stateRoutes: Route[] = [
  getRoute('/api/state', ({ res, monitor }) => send(res, 200, monitor.state())),
  getRoute('/api/stream', ({ req, res, monitor }) => openStream(req, res, monitor)),
];
