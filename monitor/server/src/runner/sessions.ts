import fs from 'node:fs';
import path from 'node:path';
import { HARNESSES } from '../../../lib/harnesses/index.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Harness-issued session ids (OpenCode ses…): opaque to the runner, but never shell characters.
const HARNESS_SESSION_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{5,127}$/;

export interface Session {
  id: string;
  resume: boolean;
}

export interface SessionEntry {
  harness: string;
  id: string;
  at: string;
}
export type Sessions = Record<string, SessionEntry>;

// <work>/sessions.json: { [actionId]: { harness, id, at } } — one headless session per (task, action).
export function readSessions(work: string): Sessions {
  try {
    const s: unknown = JSON.parse(fs.readFileSync(path.join(work, 'sessions.json'), 'utf8'));
    return s && typeof s === 'object' && !Array.isArray(s) ? s as Sessions : {};
  } catch {
    return {};
  }
}

export function savedSession(sessions: Sessions, actionId: string, harness: string): string | null {
  const e = sessions[actionId];
  if (!e || e.harness !== harness) return null;
  // Harness-issued ids are opaque; runner-created ids are UUIDs.
  const h = HARNESSES[harness];
  return h && h.sessions === 'harness' ? (typeof e.id === 'string' && HARNESS_SESSION_RE.test(e.id) ? e.id : null) : (UUID_RE.test(e.id) ? e.id : null);
}

// shortcut: read-modify-write without a lock; runs.has(key) allows one run per task, so no concurrent writers.
export function saveSession(work: string, actionId: string, harness: string, id: string): void {
  const file = path.join(work, 'sessions.json');
  const sessions = readSessions(work);
  sessions[actionId] = { harness, id, at: new Date().toISOString() };
  // tmp + rename: the board reads this file on every refresh and must never see half a write.
  fs.writeFileSync(file + '.tmp', JSON.stringify(sessions, null, 2));
  fs.renameSync(file + '.tmp', file);
}
