// Work Monitor board server — plain Node, no dependencies.
// Run: node monitor/server.js   then open http://localhost:4317
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildBoard, canMove, parsePhases, stallInfo, WIP_COLUMNS, staleOf } = require('./server/src/board/board.ts');
const { eventsPath, appendEvent, readEvents } = require('./lib/events');
const docHistory = require('./server/src/docs/doc-history.ts');
const { adapterFromEnv } = require('./server/src/jira/index.ts');
const { listAgents, saveAgent } = require('./server/src/agents/agents.ts');
const { parseSkill, applyEdits } = require('./server/src/agents/skill-form.ts');
const { DATE_RE, localDate, weekOf, daysOffFor, validDaysOff, timeBadge, capacity, calibration, estimateReport, logDates, draftHours, dayDrafts, jiraStarted, stepEnded, shouldPrompt } = require('./server/src/board/time.ts');
const { mdToHtml } = require('./server/src/board/markdown.ts');
const { contextRoot, readIndex, contextDocs, readContextFile, createContextQueue, gatherContext } = require('./server/src/context/task-context.ts');
const { ACTIONS, KEY_RE, suggestAction, reviewTarget, createRunner, runnerConfigFromEnv } = require('./server/src/runner/index.ts');
const { implementKey, branchCandidates } = require('./server/src/agents/pr-branch.ts');
const { harnessNames, HARNESSES } = require('./lib/harnesses');
const { declPath, readDeclarations, declSummary } = require('./lib/harness-decl');
const { webBuildStatus, webBuildInputs } = require('./lib/web-build');
const { spawnSync } = require('child_process');

const PORT = Number(process.env.WORK_MONITOR_PORT || 4317);
const EVENTS = eventsPath();
const WIP = { limit: Number(process.env.WIP_LIMIT || 2), reviewLimit: Number(process.env.WIP_REVIEW_LIMIT || 1) };
// Minutes an interactive AI session may stay without a new message before the card warns (warning only).
const STALL_MIN = Number(process.env.WATCH_STALL_MIN) > 0 ? Number(process.env.WATCH_STALL_MIN) : 20;
// JIRA_PHASES overrides the sub-task phases on the card; a bad value is ignored (defaults stay).
function phasesFromEnv(raw) {
  if (!raw) return undefined;
  try { return parsePhases(raw); } catch (e) { console.warn(`JIRA_PHASES ignored, using defaults: ${e.message}`); return undefined; }
}
const CLASSIFY = {
  reviewRegex: new RegExp(process.env.JIRA_REVIEW_REGEX || 'review', 'i'),
  parentReviewRegex: new RegExp(process.env.JIRA_PARENT_REVIEW_REGEX || '^review', 'i'),
  excludeRegex: new RegExp(process.env.JIRA_EXCLUDE_REGEX || 'fix', 'i'),
  phases: phasesFromEnv(process.env.JIRA_PHASES),
};
const adapter = adapterFromEnv(process.env, { onDone: () => pollJira() });
const POLL_MS = Number(process.env.JIRA_POLL_SECONDS || (adapter.name === 'mock' || adapter.name === 'agent' ? 10 : 300)) * 1000;
// Task context cache (server/src/context/task-context.ts): only when the adapter has getContext. Fetches run in the background, one at a time.
const CONTEXT_ROOT = contextRoot(process.env);
// A task card also caches its phase sub-tasks (the board's phases); review cards and everything else cache their own key only.
function phaseSubtasksOf(key) {
  const card = cardFor(key);
  return card && card.type === 'task' ? (card.phases || []).map((p) => ({ key: p.key, label: p.label })) : [];
}
const contextQueue = typeof adapter.getContext === 'function'
  ? createContextQueue({ getContext: (key) => gatherContext((k) => adapter.getContext(k), key, phaseSubtasksOf(key)), root: CONTEXT_ROOT, onChange: () => broadcast() })
  : null;
// Column order of the queue: the cards that need a human first, then the rest (done cards are never fetched).
const CONTEXT_ORDER = ['you', 'ai', 'doing'];
// The old board (one HTML file), served at /legacy until it is removed.
const LEGACY_INDEX = path.join(__dirname, 'legacy', 'index.html');
// Per-start secret: a page from another site cannot read it, so it cannot POST to this server.
const TOKEN = crypto.randomBytes(16).toString('hex');
const ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);
// The new web build (Vite base /), served at /. WORK_MONITOR_WEB_DIST is only for tests (and skips the startup build).
const WEB_DIST = path.resolve(process.env.WORK_MONITOR_WEB_DIST || path.join(__dirname, 'web', 'dist'));
const WEB_TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.map': 'application/json; charset=utf-8' };

let jira = { sprint: null, issues: [] };
let jiraError = null;
let lastJson = '';
const clients = new Set();

const runnerConfig = runnerConfigFromEnv();
const runner = runnerConfig && createRunner({ config: runnerConfig, appendEvent: (ev) => appendEvent(ev, EVENTS), onChange: () => broadcast() });

// Agent docs = top-level *.md in <cwd of the task's latest event>/.agent-work/<KEY>/. Never creates a worktree to look.
const DOC_ORDER = ['analysis.md', 'design.md', 'PLAN.md', 'implement-report.md', 'review-findings.md', 'test-checklist.md', 'test-results.md'];
const DOC_FILE_RE = /^[\w-][\w.-]*\.md$/;
const DOC_MAX = 200000;
const DIFF_MAX = 1000000;
const DOC_SHA_RE = /^[0-9a-f]{7,40}$/;
const CONTEXT_NO_HISTORY = 'Tài liệu context không có lịch sử phiên bản';
// Vendored third-party files (no CDN: the page holds the POST token). Fixed list, so no path from the URL reaches the disk.
const VENDOR = { '/vendor/diff2html.min.js': 'text/javascript; charset=utf-8', '/vendor/diff2html.min.css': 'text/css; charset=utf-8' };
function docsDir(card) {
  return card.cwd && KEY_RE.test(card.key) ? path.join(card.cwd, '.agent-work', card.key) : null;
}
function agentDocs(card) {
  const dir = docsDir(card);
  let files = [];
  try { files = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile() && DOC_FILE_RE.test(d.name)).map((d) => d.name); } catch { return []; }
  const rank = (f) => (DOC_ORDER.includes(f) ? DOC_ORDER.indexOf(f) : DOC_ORDER.length);
  return files.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((f) => {
    const stale = staleOf(dir, f);
    return { label: f, file: f, ...(stale && { stale }) };
  });
}
// The card when (key, file) is one of its listed docs: blocks ../, absolute paths and other keys.
function cardDoc(key, file) {
  const card = cardFor(key);
  return card && card.docs.some((d) => d.file === file) ? card : null;
}
function docText(buf) {
  const text = buf.subarray(0, DOC_MAX).toString('utf8');
  return buf.length > DOC_MAX ? `${text}\n\n… (cắt bớt, file dài ${buf.length} byte)` : text;
}
// Returns the file text, or null when (key, file) is not one of the card's listed docs.
// With `rev`: the file at that commit in the task's doc-history repo (docs/09 §3); context/ has no history.
function readDoc(key, file, rev) {
  const card = cardDoc(key, file);
  if (!card) return null;
  if (rev != null) {
    if (!DOC_SHA_RE.test(rev)) throw new Error(`sha không hợp lệ: ${rev}`);
    if (file.startsWith('context/')) throw new Error(CONTEXT_NO_HISTORY);
    const buf = docHistory.show(docsDir(card), rev, file);
    return buf ? docText(buf) : null;
  }
  let buf;
  if (file.startsWith('context/')) buf = readContextFile(CONTEXT_ROOT, key, file.slice('context/'.length));
  else {
    try { buf = fs.readFileSync(path.join(docsDir(card), file)); } catch { return null; } // deleted or locked since listing
  }
  return buf ? docText(buf) : null;
}

// Per harness: whether the board can restrict its permissions, and what the setup agent declared about its own config.
function harnessInfoOf(decls) {
  return Object.fromEntries(harnessNames().map((n) => {
    const d = decls[n] || null;
    return [n, { scoped: !!(HARNESSES[n].permissions && HARNESSES[n].permissions.scoped), declared: d, summary: d ? declSummary(d) : null }];
  }));
}

// issue key -> `to` of transitions waiting in the agent outbox (empty for the other adapters).
function pendingTransitionsOf() {
  return typeof adapter.pendingTransitions === 'function' ? adapter.pendingTransitions() : new Map();
}

// Last computed state: doc / log requests look up their card here instead of rebuilding the whole board.
let lastState = null;
// A review card runs only the peer review; a task card runs every lean action.
const cardActions = (c) => (c.type === 'review' ? ['review'] : Object.keys(ACTIONS));
// What a Review run reviews: a review card its own kind (peer); a task card its writer's output (self).
function reviewOf(card) {
  return card.type === 'review' ? { target: card.reviewKind, mode: 'peer' } : { target: reviewTarget(card), mode: 'self' };
}
function state() {
  lastState = buildState();
  return lastState;
}
function cardFor(key) {
  return (lastState || state()).cards.find((c) => c.key === key);
}
function contextState(key, index) {
  const q = contextQueue ? contextQueue.status(key) : { status: 'none' };
  // A cache from an earlier run counts as ok while nothing newer is fetching or failed.
  const status = q.status === 'none' && index ? 'ok' : q.status;
  return { status, ...(index && { fetchedAt: index.fetchedAt }), ...(q.error && { error: q.error }) };
}
function buildState() {
  const events = readEvents(EVENTS);
  const board = buildBoard({ ...jira, events, classifyOpts: CLASSIFY, jiraBase: process.env.JIRA_BASE_URL, wip: WIP });
  const today = localDate(new Date());
  const daysOff = daysOffFor(events, weekOf(today));
  const calib = calibration(board.cards);
  const nowMs = Date.now();
  const queued = pendingTransitionsOf();
  for (const c of board.cards) {
    // Agent mode: a proposal already waiting in the outbox (same issue, same target) shows as queued, not as a proposal.
    const isQueued = (p) => queued.get(p.issue) === p.to;
    c.queuedTransitions = (c.proposals || []).filter(isQueued).map(({ issue, label, to }) => ({ issue, label, to }));
    c.proposals = (c.proposals || []).filter((p) => !isQueued(p));
    const index = readIndex(CONTEXT_ROOT, c.key);
    // A cached context replaces the BA links (its pages hold them, with their errors); agent docs stay as they are.
    c.docs = index ? [...contextDocs(index), ...c.docs.filter((d) => !d.href || d.file), ...agentDocs(c)] : [...c.docs, ...agentDocs(c)];
    c.context = contextState(c.key, index);
    c.analyzed = c.docs.some((d) => d.file === 'analysis.md');
    c.time = timeBadge(c, { today, daysOff, calib });
    c.stall = stallInfo(c, nowMs, STALL_MIN);
    c.actions = cardActions(c);
  }
  board.capacity = capacity(board.cards, { today, daysOff });
  let agents = [];
  const running = runner ? runner.running() : [];
  if (runner) {
    agents = listAgents(runnerConfig.skillsDir, ACTIONS, runnerConfig.agentsFile, runnerConfig);
    const off = new Set(agents.filter((a) => !a.enabled).map((a) => a.name));
    const wts = runner.worktreeMap(); // shortcut: one `git worktree list` per state(); cache it if state() gets hot
    for (const c of board.cards) {
      c.worktree = wts.has(c.key);
      c.running = runner.isRunning(c.key);
      c.hasLog = runner.hasLog(c.key, c.cwd);
      c.hasPatch = c.type === 'review' && runner.hasPatch(c.key);
      c.resumable = runner.resumable(c.key, c.cwd);
      c.suggest = c.column === 'done' || c.running ? null : suggestAction(c);
      if (c.suggest && off.has(ACTIONS[c.suggest].skill)) c.suggest = null;
      const r = running.find((x) => x.key === c.key);
      c.silent = !!(r && r.silent);
      c.lastOutputAt = r ? r.lastOutputAt : null;
    }
  }
  return {
    ...board,
    jira: { adapter: adapter.name, error: jiraError, ...(adapter.syncState ? adapter.syncState() : {}), context: !!contextQueue },
    runner: runner
      ? { enabled: true, repo: runnerConfig.repo, harness: runnerConfig.harness, reviewHarness: runnerConfig.reviewHarness, harnesses: harnessNames(), harnessInfo: harnessInfoOf(readDeclarations(declPath())), actions: Object.entries(ACTIONS).map(([id, a]) => ({ id, label: a.label, skill: a.skill })), agents, running }
      : { enabled: false },
    generatedAt: new Date().toISOString(),
  };
}

// Shared by the worklog draft and the worklog POST: { card, dates } or { reason }.
function worklogTarget(key, date) {
  const dates = logDates(localDate(new Date()));
  if (typeof key !== 'string' || !KEY_RE.test(key)) return { reason: 'Mã task không hợp lệ' };
  const card = state().cards.find((c) => c.key === key);
  if (!card) return { reason: `Không có thẻ ${key}` };
  if (!dates.includes(date)) return { reason: 'Ngày phải từ thứ Hai tuần này đến hôm nay' };
  return { card, dates };
}

// Log targets of a card: the card itself (Task cha), then its phase sub-tasks. The default is the current phase's sub-task.
function worklogTargets(card) {
  // The Jira status when the card has one; the column only guesses it for a card without a statusCategory.
  const guess = card.column === 'done' ? 'done' : card.column === 'todo' ? 'new' : 'indeterminate';
  const parent = { key: card.key, label: 'Task (cha)', statusCategory: card.statusCategory || guess, oe: card.oe, logged: card.logged, remaining: card.remaining };
  const phases = (card.phases || []).map((p) => ({ key: p.key, label: p.label, statusCategory: p.statusCategory, oe: p.oe, logged: p.logged, remaining: p.remaining }));
  const current = (card.phases || []).find((p) => p.id === card.phase);
  return { targets: [parent, ...phases], target: current ? current.key : card.key };
}

const WORKLOG_EVENT_WARNING = 'Đã log vào Jira, nhưng không ghi được event — nháp có thể bị trùng';
async function logWork(body) {
  const b = body || {};
  const t = worklogTarget(b.key, b.date);
  if (t.reason) return [400, { ok: false, reason: t.reason }];
  const targets = worklogTargets(t.card).targets;
  const target = b.target == null ? t.card.key : b.target;
  const chosen = typeof target === 'string' && targets.find((x) => x.key === target);
  if (!chosen) return [400, { ok: false, reason: 'Sub-task không thuộc thẻ này' }];
  const hours = b.hours;
  const minutes = Math.round(hours * 60);
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0 || hours > 12 || minutes < 1) return [400, { ok: false, reason: 'Số giờ phải > 0 và ≤ 12' }];
  let remainingMinutes = null;
  if (b.remaining != null && b.remaining !== '') {
    if (typeof b.remaining !== 'number' || !Number.isFinite(b.remaining) || b.remaining < 0 || b.remaining > 999) return [400, { ok: false, reason: 'Remaining phải từ 0 đến 999 giờ' }];
    remainingMinutes = Math.round(b.remaining * 60);
  }
  if (b.comment != null && typeof b.comment !== 'string') return [400, { ok: false, reason: 'Comment không hợp lệ' }];
  const comment = (b.comment || '').trim();
  if (comment.length > 4000) return [400, { ok: false, reason: 'Comment dài quá 4000 ký tự' }];

  const draft = draftHours(readEvents(EVENTS), b.key, b.date);
  // No events: 09:00 that day, but never in the future (Jira's handling of a future start is unverified).
  const started = jiraStarted(draft.started ? new Date(draft.started) : new Date(Math.min(new Date(`${b.date}T09:00:00`), Date.now())));
  try {
    await adapter.logWork(target, { minutes, started, comment, remainingMinutes });
  } catch (e) {
    return [502, { ok: false, reason: e.message }]; // no retry, no event
  }
  let warning;
  // The time is already in Jira: an error status here would invite a second log.
  // Remaining set above what Jira's auto-decrease would leave = a raise; its comment is the reason for the estimate report.
  const before = chosen.remaining;
  const raised = remainingMinutes != null && before != null && remainingMinutes > Math.max(0, Math.round(before * 60) - minutes);
  const ev = { source: 'board', event: 'worklog', task: b.key, ...(target !== b.key && { issue: target }), date: b.date, minutes, ...(remainingMinutes != null && { remainingMinutes }), ...(raised && { reason: comment || '(không ghi lý do)' }) };
  try { appendEvent(ev, EVENTS); } catch { warning = WORKLOG_EVENT_WARNING; }
  // Not awaited: the reply does not wait for Jira paging; the SSE update carries the refresh.
  pollJira().catch((e) => console.error('pollJira failed:', e));
  if (adapter.name === 'agent') return [200, { ok: true, queued: true, ...(warning && { warning }) }];
  return [200, warning ? { ok: true, warning } : { ok: true }];
}

// Confirmed sub-task status changes: items = [{ issue, to }], each issue a phase sub-task of the card.
// Applied one by one; a failed item does not stop the rest. Partial failure is 200 with ok:false and per-item results.
const TRANSITION_TO = new Set(['indeterminate', 'done']);
const TRANSITION_EVENT_WARNING = 'Đã cập nhật Jira, nhưng không ghi được event';
async function transitionIssues(body) {
  const b = body || {};
  if (typeof b.key !== 'string' || !KEY_RE.test(b.key)) return [400, { ok: false, reason: 'Mã task không hợp lệ' }];
  const card = state().cards.find((c) => c.key === b.key);
  if (!card) return [400, { ok: false, reason: `Không có thẻ ${b.key}` }];
  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 10) return [400, { ok: false, reason: 'Cần từ 1 đến 10 sub-task' }];
  // The card's phase sub-tasks, and its own key when it is a task (the parent: the Implement flow proposes it too).
  const subs = new Set((card.phases || []).map((p) => p.key));
  if (card.type === 'task') subs.add(card.key);
  // A review card proposes its own status and the status of its Task Review parent.
  if (card.type === 'review') {
    subs.add(card.key);
    if (card.parentKey) subs.add(card.parentKey);
  }
  for (const it of b.items) {
    if (!it || typeof it.issue !== 'string' || !subs.has(it.issue)) return [400, { ok: false, reason: 'Sub-task không thuộc thẻ này' }];
    if (!TRANSITION_TO.has(it.to)) return [400, { ok: false, reason: 'Trạng thái đích không hợp lệ' }];
  }
  const results = [];
  const queued = pendingTransitionsOf();
  let warning;
  for (const it of b.items) {
    // Already in the target category (a stale dialog): nothing to write.
    const current = it.issue === card.key ? { statusCategory: card.statusCategory } : card.phases.find((p) => p.key === it.issue);
    if (current && current.statusCategory === it.to) {
      results.push({ issue: it.issue, ok: true, skipped: 'đã đúng trạng thái' });
      continue;
    }
    // Already waiting in the agent outbox with the same target: do not queue it twice.
    if (queued.get(it.issue) === it.to) {
      results.push({ issue: it.issue, ok: true, skipped: 'đã xếp hàng' });
      continue;
    }
    try {
      await adapter.transition(it.issue, it.to);
    } catch (e) {
      results.push({ issue: it.issue, ok: false, error: e.message });
      continue;
    }
    results.push({ issue: it.issue, ok: true });
    try { appendEvent({ source: 'board', event: 'transition', task: b.key, issue: it.issue, to: it.to }, EVENTS); } catch { warning = TRANSITION_EVENT_WARNING; }
  }
  // Not awaited: the SSE update carries the new statuses, as with worklogs.
  pollJira().catch((e) => console.error('pollJira failed:', e));
  const ok = results.every((r) => r.ok);
  return [200, { ok, results, queued: adapter.name === 'agent', ...(warning && { warning }) }];
}

// Skill editor: only a listed agent folder name reaches the disk, so the URL cannot pick another path.
const SKILL_NAME_RE = /^[a-z0-9-]+$/;
function skillFile(name) {
  if (typeof name !== 'string' || !SKILL_NAME_RE.test(name) || !listAgents(runnerConfig.skillsDir, ACTIONS, runnerConfig.agentsFile, runnerConfig).some((a) => a.name === name)) return null;
  return path.join(runnerConfig.skillsDir, name, 'SKILL.md');
}

function broadcast(force = false) {
  const s = state();
  const json = JSON.stringify({ ...s, generatedAt: undefined });
  if (!force && json === lastJson) return;
  lastJson = json;
  const msg = `data: ${JSON.stringify(s)}\n\n`;
  for (const res of clients) res.write(msg);
}

// After a good sprint: queue every open card without a cached context. Queuing only starts work in the background.
function queueContext() {
  if (!contextQueue) return;
  const rank = (c) => (CONTEXT_ORDER.includes(c.column) ? CONTEXT_ORDER.indexOf(c.column) : CONTEXT_ORDER.length);
  const cards = state().cards.filter((c) => c.column !== 'done').sort((a, b) => rank(a) - rank(b));
  for (const c of cards) {
    if (!readIndex(CONTEXT_ROOT, c.key)) contextQueue.enqueue(c.key); // enqueue refuses keys already queued or failed
  }
}

async function pollJira() {
  try {
    jira = await adapter.getSprint();
    jiraError = null;
  } catch (e) {
    jiraError = e.message; // keep the last good sprint on screen
  }
  if (!jiraError) {
    try { queueContext(); } catch (e) { console.error('queueContext failed:', e); }
  }
  try {
    broadcast();
  } catch (e) {
    console.error('broadcast failed:', e); // a throw here must not become an unhandled rejection
  }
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
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

// /: the new board (dist/index.html, token injected). /assets/<file>: its hashed files only, under WEB_DIST/assets.
// The resolved path must stay inside that folder (no ../, %2e%2e, absolute paths).
function serveWeb(res, rel) {
  const plain = 'text/plain; charset=utf-8';
  if (!fs.existsSync(path.join(WEB_DIST, 'index.html'))) return send(res, 503, 'Bản mới chưa được build — chạy: npm run build', plain);
  if (rel === '') {
    const html = fs.readFileSync(path.join(WEB_DIST, 'index.html'), 'utf8').replaceAll('__WM_TOKEN__', TOKEN);
    return send(res, 200, html, 'text/html; charset=utf-8');
  }
  let file;
  try { file = path.resolve(WEB_DIST, decodeURIComponent(rel)); } catch { return send(res, 404, 'Không có file này', plain); }
  let isFile = false;
  try { isFile = file.startsWith(path.join(WEB_DIST, 'assets') + path.sep) && fs.statSync(file).isFile(); } catch { isFile = false; }
  if (!isFile) return send(res, 404, 'Không có file này', plain);
  // Vite names every file under assets/ by its content hash, so a new build never reuses a URL.
  res.writeHead(200, { 'Content-Type': WEB_TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable' });
  return res.end(fs.readFileSync(file));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  // Blocks DNS rebinding: a foreign page re-pointed to 127.0.0.1 still sends its own Host.
  if (!ORIGINS.has(`http://${req.headers.host}`)) return send(res, 403, { ok: false, reason: 'Forbidden' });
  try {
    if (req.method === 'GET' && url.pathname === '/') return serveWeb(res, '');
    if (req.method === 'GET' && url.pathname.startsWith('/assets/')) return serveWeb(res, url.pathname.slice(1));
    if (req.method === 'GET' && url.pathname === '/legacy/') {
      res.writeHead(301, { Location: '/legacy', 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (req.method === 'GET' && url.pathname === '/legacy') {
      // shortcut: source injection needs self-contained functions; add a /lib route if more code must be shared
      const html = fs.readFileSync(LEGACY_INDEX, 'utf8').replace('__WM_TOKEN__', TOKEN).replace('/*__WM_PROMPT__*/', () => `${stepEnded}\n${shouldPrompt}\n${mdToHtml}`);
      return send(res, 200, html, 'text/html; charset=utf-8');
    }
    // Old bookmarks of the new board (/next, /next/, /next/<anything>) go to /.
    if (req.method === 'GET' && (url.pathname === '/next' || url.pathname.startsWith('/next/'))) {
      res.writeHead(301, { Location: '/', 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (req.method === 'GET' && url.pathname === '/api/worklog-draft') {
      const key = url.searchParams.get('key') || '';
      const date = url.searchParams.get('date') || localDate(new Date());
      const t = worklogTarget(key, date);
      if (t.reason) return send(res, 400, { ok: false, reason: t.reason });
      const { hours, started } = draftHours(readEvents(EVENTS), key, date);
      const { oe, logged, loggedTotal, remaining } = t.card;
      const { targets, target } = worklogTargets(t.card);
      return send(res, 200, { ok: true, key, date, dates: t.dates, hours, started, oe, logged, loggedTotal, remaining, targets, target });
    }
    if (req.method === 'GET' && url.pathname === '/api/worklog-day') {
      const date = url.searchParams.get('date') || localDate(new Date());
      if (!DATE_RE.test(date)) return send(res, 400, { ok: false, reason: 'Ngày không hợp lệ (YYYY-MM-DD)' });
      return send(res, 200, { date, items: dayDrafts(readEvents(EVENTS), date, state().cards) });
    }
    if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, state());
    if (req.method === 'GET' && url.pathname === '/api/report') {
      const s = state();
      return send(res, 200, estimateReport(s.cards, readEvents(EVENTS), { sprint: s.sprint && s.sprint.name, today: localDate(new Date()) }), 'text/plain; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/api/stream') {
      const first = state(); // before writeHead: if it throws, the error reply can still be sent
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify(first)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/log') {
      const key = url.searchParams.get('key') || '';
      const card = runner && cardFor(key);
      const text = card ? runner.logTail(key, card.cwd) : null;
      return send(res, text == null ? 404 : 200, text == null ? 'Chưa có log' : text, 'text/plain; charset=utf-8');
    }
    // PR branch suggestions for a review card: the implement key comes from its title, then origin's branch names.
    if (req.method === 'GET' && url.pathname === '/api/pr-branches') {
      if (!runner) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
      const key = url.searchParams.get('key') || '';
      const card = cardFor(key);
      if (!card) return send(res, 404, { ok: false, reason: `Không có thẻ ${key}` });
      if (card.type !== 'review') return send(res, 400, { ok: false, reason: `Thẻ ${key} không phải thẻ review` });
      const implKey = implementKey(card.title, card.key);
      return send(res, 200, { ok: true, key: implKey, ...(await branchCandidates(runnerConfig.repo, implKey)) });
    }

    if (req.method === 'GET' && url.pathname === '/api/diff') {
      const key = url.searchParams.get('key') || '';
      let text = runner ? await runner.diffAsync(key) : null;
      // A peer review card has no worktree: the diff is the patch its run wrote into the repo.
      if (text == null && runner) text = runner.patch(key);
      if (text == null) return send(res, 404, 'Task chưa có worktree', 'text/plain; charset=utf-8');
      // Notes go first: the board hands everything from the first "diff --git" to diff2html, which drops stray lines.
      const head = (runner.isRunning(key) ? '(agent đang chạy — diff chưa xong)\n\n' : '')
        + (text.length > DIFF_MAX ? `… (cắt bớt, diff dài ${text.length} ký tự — mở editor để xem hết)\n\n` : '');
      return send(res, 200, head + (text.slice(0, DIFF_MAX) || '(không có thay đổi)'), 'text/plain; charset=utf-8');
    }
    if (req.method === 'GET' && Object.hasOwn(VENDOR, url.pathname)) {
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'web', url.pathname), 'utf8'), VENDOR[url.pathname]);
    }
    if (req.method === 'GET' && url.pathname === '/api/skill') {
      if (!runner) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
      const name = url.searchParams.get('name') || '';
      const file = skillFile(name);
      if (!file) return send(res, 404, { ok: false, reason: `Không có agent ${name}` });
      const { eol, frontmatter, ...skill } = parseSkill(fs.readFileSync(file, 'utf8'));
      return send(res, 200, { ok: true, name, ...skill });
    }
    if (req.method === 'GET' && url.pathname === '/api/doc') {
      const text = readDoc(url.searchParams.get('key') || '', url.searchParams.get('file') || '', url.searchParams.get('rev'));
      return send(res, text == null ? 404 : 200, text == null ? 'Không có file này' : text, 'text/plain; charset=utf-8');
    }
    // Version list of one agent doc, newest first, 20 per page (docs/09 §3). Not for context/ (own cache).
    if (req.method === 'GET' && url.pathname === '/api/doc/versions') {
      const file = url.searchParams.get('file') || '';
      const card = cardDoc(url.searchParams.get('key') || '', file);
      if (!card) return send(res, 404, { ok: false, reason: 'Không có file này' });
      if (file.startsWith('context/')) return send(res, 400, { ok: false, reason: CONTEXT_NO_HISTORY });
      return send(res, 200, docHistory.versions(docsDir(card), file, { skip: Number(url.searchParams.get('skip') || 0) }));
    }
    // Unified patch of one agent doc between two versions.
    if (req.method === 'GET' && url.pathname === '/api/doc/diff') {
      const file = url.searchParams.get('file') || '';
      const from = url.searchParams.get('from') || '';
      const to = url.searchParams.get('to') || '';
      if (!DOC_SHA_RE.test(from) || !DOC_SHA_RE.test(to)) return send(res, 400, { ok: false, reason: 'sha không hợp lệ' });
      const card = cardDoc(url.searchParams.get('key') || '', file);
      if (!card) return send(res, 404, { ok: false, reason: 'Không có file này' });
      if (file.startsWith('context/')) return send(res, 400, { ok: false, reason: CONTEXT_NO_HISTORY });
      const patch = docHistory.diff(docsDir(card), file, from, to);
      if (patch == null) return send(res, 404, { ok: false, reason: 'Không có phiên bản này' });
      return send(res, 200, patch, 'text/plain; charset=utf-8');
    }

    if (req.method === 'POST') {
      if (!ORIGINS.has(req.headers.origin) || req.headers['x-wm-token'] !== TOKEN) return send(res, 403, { ok: false, reason: 'Forbidden' });
      const body = await readBody(req);

      if (url.pathname === '/api/move') {
        const check = canMove(state(), body.key, body.column);
        if (!check.ok) return send(res, 409, check);
        appendEvent({ source: 'board', event: 'move', task: body.key, column: body.column }, EVENTS);
        broadcast();
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/api/days-off') {
        const monday = weekOf(localDate(new Date()));
        const days = validDaysOff(body && body.days, monday);
        if (!days) return send(res, 400, { ok: false, reason: 'Ngày nghỉ không hợp lệ (T2–T6 của tuần này)' });
        appendEvent({ source: 'board', event: 'days-off', week: monday, days }, EVENTS);
        broadcast();
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/api/worklog') {
        const [code, out] = await logWork(body);
        return send(res, code, out);
      }
      if (url.pathname === '/api/transition') {
        const [code, out] = await transitionIssues(body);
        return send(res, code, out);
      }
      if (url.pathname === '/api/context/refresh') {
        const key = body?.key;
        if (typeof key !== 'string' || !KEY_RE.test(key)) return send(res, 400, { ok: false, reason: 'Mã task không hợp lệ' });
        if (!contextQueue) return send(res, 400, { ok: false, reason: 'Adapter Jira không hỗ trợ lấy tài liệu' });
        if (!cardFor(key)) return send(res, 400, { ok: false, reason: `Không có thẻ ${key}` });
        // Forced: a failed key is fetched again. A key already queued or running is not queued twice.
        return send(res, 200, { ok: true, queued: contextQueue.enqueue(key, { force: true }) });
      }
      if (url.pathname === '/api/refresh') {
        if (adapter.sync) {
          const started = adapter.sync();
          broadcast(true);
          return send(res, 200, { ok: true, syncing: true, started });
        }
        await pollJira();
        return send(res, 200, jiraError ? { ok: false, reason: jiraError } : { ok: true });
      }
      if (url.pathname === '/api/run') {
        if (!runner) return send(res, 400, { ok: false, reason: 'Chưa cấu hình RUNNER_REPO trong monitor/.env' });
        const board = state();
        const card = board.cards.find((c) => c.key === body.key);
        if (!card) return send(res, 404, { ok: false, reason: `Không có thẻ ${body.key}` });
        if (!card.actions.includes(body.action)) return send(res, 400, { ok: false, reason: `Thẻ ${card.key} không chạy được hành động ${body.action}` });
        if (!WIP_COLUMNS.has(card.column)) {
          const check = canMove(board, card.key, 'ai');
          if (!check.ok) return send(res, 409, check);
        }
        const note = typeof body.note === 'string' ? body.note.slice(0, 4000) : '';
        const review = body.action === 'review' ? reviewOf(card) : {};
        const info = await runner.start({ key: card.key, title: card.title, action: body.action, note, session: body.session === 'new' ? 'new' : 'continue', ...review, branch: body.branch });
        return send(res, 200, { ok: true, ...info });
      }
      if (url.pathname === '/api/open-editor') {
        if (!runner) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
        return send(res, 200, { ok: true, ...runner.openEditor(body && body.key) });
      }
      if (url.pathname === '/api/cancel') {
        if (!runner) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
        runner.cancel(body.key);
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/api/agents') {
        if (!runner) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
        const b = body || {};
        if (!listAgents(runnerConfig.skillsDir, ACTIONS, runnerConfig.agentsFile, runnerConfig).some((a) => a.name === b.name)) return send(res, 404, { ok: false, reason: `Không có agent ${b.name}` });
        saveAgent(runnerConfig.agentsFile, b.name, { harness: b.harness, model: b.model, agent: b.agent, enabled: b.enabled });
        broadcast(true);
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/api/skill') {
        if (!runner) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
        const b = body || {};
        const file = skillFile(b.name);
        if (!file) return send(res, 404, { ok: false, reason: `Không có agent ${b.name}` });
        let text;
        try {
          text = applyEdits(fs.readFileSync(file, 'utf8'), b);
        } catch (e) {
          return send(res, e.code === 409 ? 409 : 400, { ok: false, reason: e.message });
        }
        // tmp + rename: a half-written SKILL.md would reach the next agent run.
        fs.writeFileSync(file + '.tmp', text);
        fs.renameSync(file + '.tmp', file);
        broadcast(true);
        return send(res, 200, { ok: true, version: parseSkill(text).version });
      }
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 400, { ok: false, reason: e.message });
  }
});

// Startup build (not when WORK_MONITOR_WEB_DIST is set: tests never build). Runs the build once when it is missing,
// warns when it is older than the sources, and never refuses to run an existing (stale) build.
function ensureWebBuild() {
  const status = webBuildStatus(webBuildInputs(), fs);
  if (status === 'no-deps') {
    console.error('Chưa cài dependencies — chạy: npm ci && npm run build');
    process.exit(1);
  }
  if (status === 'missing') {
    console.log('Chưa có bản build của board — đang chạy npm run build…');
    const win = process.platform === 'win32';
    const r = spawnSync(win ? 'npm.cmd' : 'npm', ['run', 'build'], { cwd: path.join(__dirname, '..'), stdio: 'inherit', shell: win });
    if (r.status !== 0) {
      console.error('Build lỗi — sửa lỗi rồi chạy lại: npm run build');
      process.exit(1);
    }
  } else if (status === 'stale') {
    console.warn('⚠ Bản build của board cũ hơn mã nguồn — chạy: npm run build để cập nhật');
  }
}
if (!process.env.WORK_MONITOR_WEB_DIST) ensureWebBuild();

// Only listen on loopback: the board is personal.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Work Monitor: http://localhost:${PORT}  (jira=${adapter.name}, events=${EVENTS})`);
  console.log(runner ? `Runner: repo=${runnerConfig.repo} harness=${runnerConfig.harness} review=${runnerConfig.reviewHarness}` : 'Runner: tắt (chưa có RUNNER_REPO)');
});

fs.mkdirSync(path.dirname(EVENTS), { recursive: true });
fs.watchFile(EVENTS, { interval: 1000 }, () => {
  try {
    broadcast();
  } catch (e) {
    console.error('broadcast failed:', e); // same as pollJira: a throw here must not crash the watcher
  }
});
setInterval(pollJira, POLL_MS);
// Silence and stall change with time, not with events: re-send the state every minute (broadcast skips unchanged JSON).
setInterval(() => {
  try {
    broadcast();
  } catch (e) {
    console.error('broadcast failed:', e);
  }
}, 60000);
setInterval(() => { for (const res of clients) res.write(': keep-alive\n\n'); }, 25000);
pollJira();
