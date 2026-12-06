// Host / Origin / token checks. Only the board's own origins may reach it; a POST also needs the per-start token.
import crypto from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

// Per-start secret: a page from another site cannot read it, so it cannot POST to this server.
export function newToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function allowedOrigins(port: number): Set<string> {
  return new Set([`http://localhost:${port}`, `http://127.0.0.1:${port}`]);
}

// Blocks DNS rebinding: a foreign page re-pointed to 127.0.0.1 still sends its own Host.
export function isAllowedHost(headers: IncomingHttpHeaders, origins: Set<string>): boolean {
  return origins.has(`http://${headers.host}`);
}

export function isAllowedPost(headers: IncomingHttpHeaders, origins: Set<string>, token: string): boolean {
  return headers.origin !== undefined && origins.has(headers.origin) && headers['x-wm-token'] === token;
}
