// @ts-check
// Append-only JSONL event log shared by hooks, skills and the board.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const NEWLINE = 0x0a;

/**
 * Per file: what was already read, so a poll parses only the bytes appended since.
 * @typedef {{ ino: number, birthtimeMs: number, offset: number, events: Record<string, any>[], tail: Buffer }} EventsCache
 */
/** @type {Map<string, EventsCache>} */
const cache = new Map();

/** @param {NodeJS.ProcessEnv} [env] */
function eventsPath(env = process.env) {
  return env.WORK_MONITOR_EVENTS || path.join(os.homedir(), '.work-monitor', 'events.jsonl');
}

/**
 * @param {Record<string, unknown>} ev
 * @param {string} [file]
 */
function appendEvent(ev, file = eventsPath()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), ...ev }) + '\n');
}

/**
 * Whether the file at this path is no longer the one that was read: truncated, or replaced by another file.
 * @param {EventsCache} entry
 * @param {fs.Stats} st
 */
function isReplaced(entry, st) {
  if (st.size < entry.offset) return true;
  // On Windows ino can be 0 for every file: then only truncation is detectable.
  return st.ino !== 0 && (st.ino !== entry.ino || st.birthtimeMs !== entry.birthtimeMs);
}

/**
 * Reads bytes [entry.offset, size) and parses the complete lines among them. A trailing partial line stays in `tail`.
 * @param {string} file
 * @param {EventsCache} entry
 * @param {number} size
 */
function readAppended(file, entry, size) {
  const chunk = Buffer.alloc(size - entry.offset);
  const fd = fs.openSync(file, 'r');
  let got = 0;
  try {
    while (got < chunk.length) {
      const n = fs.readSync(fd, chunk, got, chunk.length - got, entry.offset + got);
      if (n === 0) break;
      got += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  entry.offset += got;
  // Split on the newline byte, never on decoded text: a multi-byte UTF-8 character cannot contain 0x0A.
  const data = Buffer.concat([entry.tail, chunk.subarray(0, got)]);
  const lastNewline = data.lastIndexOf(NEWLINE);
  if (lastNewline < 0) {
    entry.tail = data;
    return;
  }
  entry.tail = data.subarray(lastNewline + 1);
  for (const line of data.subarray(0, lastNewline).toString('utf8').split('\n')) parseLineInto(line, entry.events);
}

/**
 * @param {string} line
 * @param {Record<string, any>[]} out
 */
function parseLineInto(line, out) {
  if (!line.trim()) return;
  try { out.push(JSON.parse(line)); } catch { /* skip a corrupt line, keep the rest */ }
}

/**
 * Returns a fresh array on every call; the event objects are shared with the cache, so callers must not mutate them.
 * @param {string} [file]
 * @returns {Record<string, any>[]}
 */
function readEvents(file = eventsPath()) {
  const key = path.resolve(file);
  let st;
  try { st = fs.statSync(key); } catch { cache.delete(key); return []; }
  let entry = cache.get(key);
  if (!entry || isReplaced(entry, st)) {
    entry = { ino: st.ino, birthtimeMs: st.birthtimeMs, offset: 0, events: [], tail: Buffer.alloc(0) };
    cache.set(key, entry);
  }
  if (st.size > entry.offset) {
    try {
      readAppended(key, entry, st.size);
    } catch {
      // The file vanished or became unreadable between stat and read: report nothing, read again next time.
      cache.delete(key);
      return [];
    }
  }
  return entry.events.slice();
}

module.exports = { eventsPath, appendEvent, readEvents };
