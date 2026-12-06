// JSON request bodies: read with the old 100 KB cap, then checked with the route's zod schema (shared/src/api.ts).
import type { IncomingMessage } from 'node:http';
import type { z } from 'zod';
import { INVALID_BODY } from '../../../shared/src/api.ts';

const MAX_BODY_CHARS = 1e5;

export function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c: Buffer) => { data += c; if (data.length > MAX_BODY_CHARS) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// The first failing field's reason, in the Vietnamese wording of the schema.
export function parseBody<T>(schema: z.ZodType<T>, raw: unknown): { ok: true; data: T } | { ok: false; reason: string } {
  const result = schema.safeParse(raw);
  if (result.success) return { ok: true, data: result.data };
  return { ok: false, reason: result.error.issues[0]?.message ?? INVALID_BODY };
}
