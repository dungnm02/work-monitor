// Append-only JSONL event log shared by hooks, skills and the board.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

function eventsPath() {
  return process.env.WORK_MONITOR_EVENTS || path.join(os.homedir(), '.work-monitor', 'events.jsonl');
}

function appendEvent(ev, file = eventsPath()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), ...ev }) + '\n');
}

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
