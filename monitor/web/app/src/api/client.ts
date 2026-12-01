// Thin fetch wrapper for the board's own API. Every request carries the per-start POST token.
import type { z } from 'zod';

const TIMEOUT_MS = 15000;

export class ApiError extends Error {
  readonly status: number;
  readonly reason: string;
  constructor(status: number, reason: string) {
    super(reason);
    this.name = 'ApiError';
    this.status = status;
    this.reason = reason;
  }
}

let token: string | undefined;
// Read once: the page holds the token for its whole life (the server injects it into index.html).
function wmToken(): string {
  if (token === undefined) token = document.querySelector<HTMLMetaElement>('meta[name="wm-token"]')?.content ?? '';
  return token;
}

function withTimeout(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function reasonOf(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const body = JSON.parse(text) as { reason?: unknown };
    if (typeof body.reason === 'string') return body.reason;
  } catch {
    // Not JSON: the text body is the reason (the server answers some errors as plain text).
  }
  return text || res.statusText;
}

async function send(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('x-wm-token', wmToken());
  const res = await fetch(url, { ...init, headers, signal: withTimeout(signal) });
  if (!res.ok) throw new ApiError(res.status, await reasonOf(res));
  return res;
}

// With a schema, the reply is checked with zod.parse and a mismatch throws a ZodError.
// Use no schema when the caller checks the shape itself (the board's live state does).
export async function getJson<T>(url: string, schema?: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  const res = await send(url, { method: 'GET' }, signal);
  const data: unknown = await res.json();
  return schema ? schema.parse(data) : (data as T);
}

export async function getText(url: string, signal?: AbortSignal): Promise<string> {
  const res = await send(url, { method: 'GET' }, signal);
  return res.text();
}

export async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await send(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, signal);
  return (await res.json()) as T;
}
