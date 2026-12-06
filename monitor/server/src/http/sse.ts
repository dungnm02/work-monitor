// Live updates: GET /api/stream keeps the response open; broadcast() (in monitor.ts) and the keep-alive write to it.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Monitor } from '../monitor.ts';

export function openStream(req: IncomingMessage, res: ServerResponse, monitor: Monitor): void {
  const first = monitor.state(); // before writeHead: if it throws, the error reply can still be sent
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  res.write(`data: ${JSON.stringify(first)}\n\n`);
  monitor.clients.add(res);
  req.on('close', () => monitor.clients.delete(res));
}

// A comment line the browser ignores: keeps idle connections from being closed by proxies.
export function writeKeepAlive(clients: Set<ServerResponse>): void {
  for (const res of clients) res.write(': keep-alive\n\n');
}
