// Work Monitor board server — plain Node, no dependencies.
// Run: node monitor/server.js   then open http://localhost:4317
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { buildBoard, canMove } = require('./lib/board');
const { eventsPath, appendEvent, readEvents } = require('./lib/events');
const { adapterFromEnv } = require('./lib/jira');

const PORT = Number(process.env.WORK_MONITOR_PORT || 4317);
const EVENTS = eventsPath();
const WIP = { limit: Number(process.env.WIP_LIMIT || 2), reviewLimit: Number(process.env.WIP_REVIEW_LIMIT || 1) };
const CLASSIFY = {
  reviewRegex: new RegExp(process.env.JIRA_REVIEW_REGEX || 'review', 'i'),
  excludeRegex: new RegExp(process.env.JIRA_EXCLUDE_REGEX || 'fix', 'i'),
};
const adapter = adapterFromEnv();
const POLL_MS = Number(process.env.JIRA_POLL_SECONDS || (adapter.name === 'mock' ? 10 : 300)) * 1000;
const INDEX = path.join(__dirname, 'web', 'index.html');

let jira = { sprint: null, issues: [] };
let jiraError = null;
let lastJson = '';
const clients = new Set();

function state() {
  const board = buildBoard({ ...jira, events: readEvents(EVENTS), classifyOpts: CLASSIFY, jiraBase: process.env.JIRA_BASE_URL, wip: WIP });
  return { ...board, jira: { adapter: adapter.name, error: jiraError }, generatedAt: new Date().toISOString() };
}

function broadcast(force = false) {
  const s = state();
  const json = JSON.stringify({ ...s, generatedAt: undefined });
  if (!force && json === lastJson) return;
  lastJson = json;
  const msg = `data: ${JSON.stringify(s)}\n\n`;
  for (const res of clients) res.write(msg);
}

async function pollJira() {
  try {
    jira = await adapter.getSprint();
    jiraError = null;
  } catch (e) {
    jiraError = e.message; // keep the last good sprint on screen
  }
  broadcast();
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/') return send(res, 200, fs.readFileSync(INDEX, 'utf8'), 'text/html; charset=utf-8');
    if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, state());
    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify(state())}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/move') {
      const { key, column } = await readBody(req);
      const check = canMove(state(), key, column);
      if (!check.ok) return send(res, 409, check);
      appendEvent({ source: 'board', event: 'move', task: key, column }, EVENTS);
      broadcast();
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/refresh') {
      await pollJira();
      return send(res, 200, { ok: true });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 400, { error: e.message });
  }
});

// Only listen on loopback: the board is personal and has no auth.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Work Monitor: http://localhost:${PORT}  (jira=${adapter.name}, events=${EVENTS})`);
});

fs.mkdirSync(path.dirname(EVENTS), { recursive: true });
fs.watchFile(EVENTS, { interval: 1000 }, () => broadcast());
setInterval(pollJira, POLL_MS);
setInterval(() => { for (const res of clients) res.write(': keep-alive\n\n'); }, 25000);
pollJira();
