// @ts-check
// Append-only JSONL event log shared by hooks, skills and the board.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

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
 * @param {string} [file]
 * @returns {Record<string, any>[]}
 */
function readEvents(file = eventsPath()) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip a corrupt line, keep the rest */ }
  }
  return out;
}

module.exports = { eventsPath, appendEvent, readEvents };
