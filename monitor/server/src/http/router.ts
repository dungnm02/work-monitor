// The route table: each route is a method, a path (or a matcher) and a handler. A POST route validates its body first.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { z } from 'zod';
import type { Config } from '../config.ts';
import type { Monitor } from '../monitor.ts';
import { parseBody } from './body.ts';

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  // The JSON body of a POST, not validated yet (only the POST routes read it).
  body: unknown;
  monitor: Monitor;
  config: Config;
  token: string;
}

export type Handler = (ctx: Ctx) => void | Promise<void>;

export interface Route {
  method: 'GET' | 'POST';
  match: string | ((pathname: string) => boolean);
  run: Handler;
}

export function send(res: ServerResponse, code: number, body: unknown, type = 'application/json; charset=utf-8'): void {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

export function getRoute(match: Route['match'], run: Handler): Route {
  return { method: 'GET', match, run };
}

// An invalid body answers 400 with the schema's reason; the handler only sees a valid body.
export function postRoute<T>(path: string, schema: z.ZodType<T>, handle: (ctx: Ctx, data: T) => void | Promise<void>): Route {
  return {
    method: 'POST',
    match: path,
    run: (ctx) => {
      const parsed = parseBody(schema, ctx.body);
      if (!parsed.ok) return send(ctx.res, 400, { ok: false, reason: parsed.reason });
      return handle(ctx, parsed.data);
    },
  };
}

export function findRoute(routes: Route[], method: string | undefined, pathname: string): Route | undefined {
  return routes.find((r) => r.method === method && (typeof r.match === 'string' ? r.match === pathname : r.match(pathname)));
}

// Error text for a caught value (a thrown Error carries the Vietnamese reason).
export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
