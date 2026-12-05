// Pure board logic: Jira issues + local events -> kanban columns, WIP rules, priority.
'use strict';
const fs = require('fs');
const path = require('path');
const { headOf } = require('./doc-history');

const COLUMNS = ['todo', 'ai', 'you', 'doing', 'others', 'done'];
const WIP_COLUMNS = new Set(['ai', 'you', 'doing']);

const DEFAULT_CLASSIFY = { reviewRegex: /review/i, parentReviewRegex: /^review/i, excludeRegex: /fix/i };

// Company sub-tasks of a Task Implement, in workflow order. Override with JIRA_PHASES (see parsePhases).
const PHASES = [
  { id: 'analyze', label: 'Analyze', re: /analy[sz]/i },
  { id: 'design', label: 'Design', re: /design/i },
  { id: 'implement', label: 'Implement', re: /implement/i },
  { id: 'selftest', label: 'Self test', re: /self[\s-]?test|integrat/i },
];
// Workflow step (docs/03-workflow-rebuild.md) -> the phase it works in.
const STEP_PHASE = {
  P1: 'analyze', P2: 'analyze',
  P3: 'design', P4: 'design',
  P7: 'implement', P8: 'implement', P9: 'implement',
  P10: 'selftest',
};
// Action the runner started (run-start event) -> the phase it works in. Used when it is newer than the step.
// `review` has no entry: it works in whatever phase the step is in.
const ACTION_PHASE = {
  analyze: 'analyze', options: 'design', design: 'design',
  plan: 'implement', implement: 'implement',
  'test-checklist': 'selftest',
};
// Short Vietnamese names of the steps, shown on the card.
const STEP_LABELS = {
  P1: 'Nhận yêu cầu', P2: 'Duyệt phân tích', P3: 'Chọn phương án', P4: 'Duyệt design',
  P7: 'Duyệt plan logic', P8: 'Duyệt diff + finding', P9: 'Chạy với BE thật',
  P10: 'Self test', P14: 'Duyệt worklog', R1: 'Duyệt design + checklist', R2: 'Quyết định design', R3: 'Duyệt PR + finding',
  R4: 'Chạy thử local', R5: 'Quyết định PR',
};

// JIRA_PHASES="Analyze=analy[sz];Design=design" -> [{ id, label, re }]. Throws on a bad entry or regex.
function parsePhases(text) {
  const out = [];
  for (const part of String(text).split(';')) {
    if (!part.trim()) continue;
    const eq = part.indexOf('=');
    const label = eq < 0 ? '' : part.slice(0, eq).trim();
    const src = eq < 0 ? '' : part.slice(eq + 1).trim();
    const id = label.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!label || !src || !id) throw new Error(`phase entry needs Label=regex: "${part.trim()}"`);
    let re;
    try { re = new RegExp(src, 'i'); } catch (e) { throw new Error(`bad regex for ${label}: ${e.message}`); }
    out.push({ id, label, re });
  }
  if (!out.length) throw new Error('no phases given');
  return out;
}

// A sub-task that is neither a review nor excluded, and whose summary matches a phase -> that phase (else null).
function phaseFor(issue, opts = DEFAULT_CLASSIFY) {
  if (!issue.subtask) return null;
  const summary = issue.summary || '';
  if (opts.excludeRegex.test(summary) || opts.reviewRegex.test(summary)) return null;
  return (opts.phases || PHASES).find((p) => p.re.test(summary)) || null;
}

// Raw issue: { key, summary, subtask, statusCategory: 'new'|'indeterminate'|'done', parentKey?, url?, description?,
//   oe?, remaining?, logged? (seconds), due?, start? ('YYYY-MM-DD') }
// -> 'task' | 'review' | null (not shown on the board)
function classify(issue, opts = DEFAULT_CLASSIFY) {
  const excluded = opts.excludeRegex.test(issue.summary);
  if (issue.subtask) {
    // Review sub-tasks are always cards, also while To Do (they have their own flow, not the author's phases).
    // Phase sub-tasks (Analyze, Design...) are not cards: buildBoard attaches them to their parent.
    const isReview = opts.reviewRegex.test(issue.summary) && !excluded;
    return isReview ? 'review' : null;
  }
  // Parent "Task Review" is just a container; parent "Task Implement" is the main card.
  // Container = title starts with "Review" (WM-10 — "review" mid-title is a normal task).
  const parentReviewRegex = opts.parentReviewRegex || DEFAULT_CLASSIFY.parentReviewRegex;
  return parentReviewRegex.test(issue.summary) && !excluded ? null : 'task';
}

// events.jsonl lines written before the neutral events (docs/07 section 4): Claude hook names -> neutral names.
const LEGACY_EVENTS = { UserPromptSubmit: 'prompt', Notification: 'waiting', Stop: 'stop' };

// Map one local event to the column it implies. Returns null when the event does not move the card.
function columnFromEvent(ev) {
  switch (LEGACY_EVENTS[ev.event] || ev.event) {
    case 'prompt':
      return { column: 'ai', reason: 'AI đang chạy' };
    case 'waiting': {
      const permission = ev.permission !== undefined ? !!ev.permission : /permission|quyền/i.test(ev.message || '');
      return { column: 'you', reason: permission ? 'AI đang xin quyền' : 'AI đang chờ bạn', urgent: permission };
    }
    case 'stop':
      return fromStatus(ev);
    case 'run-start':
      return { column: 'ai', reason: `▶ ${ev.action} · ${ev.harness}` };
    case 'run-end':
      if (ev.status && ev.status.status) return fromStatus(ev);
      if (ev.timedOut) return { column: 'you', reason: `Quá thời gian — đã dừng ${ev.action}`, blocked: true };
      if (ev.canceled) return { column: 'you', reason: `Đã huỷ ${ev.action}` };
      if (ev.exitCode === 0) return { column: 'you', reason: `${ev.action} xong (không có status) — xem log` };
      if (ev.limit) return { column: 'you', reason: `Hết quota harness — ${ev.limit.resets ? `reset ${ev.limit.resets}` : 'thử lại sau'}` };
      return { column: 'you', reason: `Agent lỗi (exit ${ev.exitCode}) — xem log`, blocked: true };
    case 'move':
      return { column: ev.column, reason: 'Bạn chuyển tay' };
    default:
      return null;
  }
}

// A Stop event may carry the skill's status line (written during this run).
function fromStatus(ev) {
  const s = ev.status;
  if (!s || !s.status) return { column: 'you', reason: 'AI đã dừng' };
  const base = statusFields(s);
  switch (s.status) {
    case 'waiting-others':
      return { ...base, column: 'others', reason: s.next || 'Chờ người khác' };
    case 'blocked':
    case 'failed':
      return { ...base, column: 'you', reason: s.note || s.next || 'Bị kẹt', blocked: true };
    default: // done | needs-human
      return { ...base, column: 'you', reason: s.next || 'AI đã xong' };
  }
}

// Display fields of a status line. Agents write free text; only accept step codes from the rebuild doc (P7, R3, X6...).
function statusFields(s) {
  const step = /^[PRX]\d{1,2}$/.test(s.step || '') ? s.step : null;
  const target = typeof s.target === 'string' ? s.target : null; // reviewer: design | plan | code
  return { step, next: s.next || null, skill: s.skill || null, mode: s.mode || null, target, findings: s.findings || null, size: s.size || null };
}

// Interactive session that stays "AI đang chạy" after its last prompt for stallMin minutes -> { minutes }, else null.
// Only a hook prompt counts: runner runs ('▶ …') have their own silence warning, and a manual move to 'ai' is not a prompt.
function stallInfo(card, nowMs, stallMin) {
  if (!card || card.column !== 'ai' || card.reason !== 'AI đang chạy' || !card.since) return null;
  const since = Date.parse(card.since);
  if (!Number.isFinite(since)) return null;
  const minutes = (nowMs - since) / 60000;
  return minutes >= stallMin ? { minutes: Math.floor(minutes) } : null;
}

function buildBoard({ sprint, issues, events, classifyOpts, jiraBase, wip = { limit: 2, reviewLimit: 1 } }) {
  const opts = classifyOpts || DEFAULT_CLASSIFY;
  const phaseDefs = opts.phases || PHASES;
  const phaseSubs = new Map(); // parentKey -> [{ phase, issue }]: phase sub-tasks, attached to their card below
  for (const issue of issues) {
    const phase = issue.parentKey && phaseFor(issue, opts);
    if (!phase) continue;
    if (!phaseSubs.has(issue.parentKey)) phaseSubs.set(issue.parentKey, []);
    phaseSubs.get(issue.parentKey).push({ phase, issue });
  }
  const lastByTask = new Map();
  const lastPrompt = new Map();
  const lastCwd = new Map();
  const lastStatus = new Map(); // task -> { fields, mtime }: newest status line seen, for Stops / run-ends without one
  const lastRun = new Map(); // task -> { action, ts }: newest run-start (the action the runner started)
  const ranPlan = new Set(); // tasks with a run-start of plan: the design was accepted before planning
  // shortcut: events carry only the last status line of a run, so a chained run can miss the size; upgrade by reading status.jsonl.
  const analyzerSize = new Map(); // task -> { size, mtime }: from requirement-analyzer, kept after later skills
  for (let ev of events) {
    if (!ev || !ev.task || !ev.ts) continue;
    if (LEGACY_EVENTS[ev.event]) ev = { ...ev, event: LEGACY_EVENTS[ev.event] };
    if (ev.root || ev.cwd) lastCwd.set(ev.task, ev.root || ev.cwd); // repo root holds .agent-work; old hook events only have cwd
    if (ev.event === 'prompt' || ev.event === 'run-start') lastPrompt.set(ev.task, ev.ts);
    if (ev.event === 'run-start') {
      if (!lastRun.has(ev.task) || ev.ts >= lastRun.get(ev.task).ts) lastRun.set(ev.task, { action: ev.action, ts: ev.ts });
      if (ev.action === 'plan') ranPlan.add(ev.task);
    }
    const ends = ev.event === 'stop' || ev.event === 'run-end';
    // Remember even a stale line (it is still the newest status of the task), but never an older one
    // than already remembered — another checkout of the same task may hold an older status.jsonl.
    if (ends && ev.status && ev.status.status) {
      const mtime = ev.statusMtime || ev.ts;
      const known = lastStatus.get(ev.task);
      if (!known || mtime >= known.mtime) lastStatus.set(ev.task, { fields: statusFields(ev.status), mtime });
    }
    // Before the stale-status nulling below: an analyzer line from an earlier run still holds the size.
    if (ends && ev.status && ev.status.skill === 'requirement-analyzer' && ev.status.mode !== 'diff-docs' && ev.status.size) {
      const mtime = ev.statusMtime || ev.ts;
      const known = analyzerSize.get(ev.task);
      if (!known || mtime >= known.mtime) analyzerSize.set(ev.task, { size: ev.status.size, mtime });
    }
    // A status line written before the current prompt belongs to an earlier run — ignore it.
    if (ends && ev.status && ev.statusMtime && lastPrompt.has(ev.task) && ev.statusMtime < lastPrompt.get(ev.task)) {
      ev = { ...ev, status: null };
    }
    let implied = columnFromEvent(ev);
    if (!implied) continue;
    // No usable status now: keep the last known step / next / skill / mode (display only, never the column).
    if (ends && !(ev.status && ev.status.status) && lastStatus.has(ev.task)) {
      const known = lastStatus.get(ev.task);
      implied = { ...known.fields, stepAt: known.mtime, ...implied };
      if (ev.event === 'stop') implied.reason = ['AI đã dừng', implied.step, implied.next].filter(Boolean).join(' · ');
    }
    // When the step came from this event's own status line, it is as new as that line.
    if (implied.step && !implied.stepAt) implied.stepAt = ev.statusMtime || ev.ts;
    const prev = lastByTask.get(ev.task);
    // A non-urgent waiting notice right after a stop adds nothing; keep the richer stop details.
    if (ev.event === 'waiting' && !implied.urgent && prev && prev.column === 'you') continue;
    if (!prev || ev.ts >= prev.ts) lastByTask.set(ev.task, { ...implied, ts: ev.ts, repo: ev.repo || (prev && prev.repo) || null });
  }

  const hours = (s) => (s == null ? null : s / 3600);
  const issuesByKey = new Map(issues.map((i) => [i.key, i]));
  const reviewSubs = new Map(); // parentKey -> review sub-task issues, for the parent's status in a review's proposals
  for (const issue of issues) {
    if (!issue.parentKey || classify(issue, opts) !== 'review') continue;
    if (!reviewSubs.has(issue.parentKey)) reviewSubs.set(issue.parentKey, []);
    reviewSubs.get(issue.parentKey).push(issue);
  }
  const cards = [];
  for (const issue of issues) {
    const type = classify(issue, opts);
    if (!type) continue;
    const local = lastByTask.get(issue.key);
    let column;
    let extra = {};
    if (issue.statusCategory === 'done') column = 'done';
    else if (local) { column = local.column; extra = local; }
    else column = issue.statusCategory === 'new' ? 'todo' : 'doing';
    const phases = phaseList(phaseSubs.get(issue.key) || [], phaseDefs, { jiraBase, hours });
    const step = extra.step || null;
    const run = lastRun.get(issue.key) || null;
    const actionNewer = !!run && (!step || run.ts > (extra.stepAt || ''));
    const phase = pickPhase(step, phases, { action: run && run.action, actionNewer });
    const isTask = type === 'task';
    const reviewParent = isTask ? null : issue.parentKey || null;
    cards.push({
      key: issue.key,
      title: issue.summary,
      type,
      column,
      statusCategory: issue.statusCategory,
      reason: extra.reason || null,
      step,
      stepLabel: (step && STEP_LABELS[step]) || null,
      phases,
      phase,
      phaseHint: phaseHint(phases, phase),
      reviewKind: isTask ? null : reviewKindOf(issue.summary),
      parentKey: reviewParent,
      proposals: isTask
        ? proposalsFor(phases, phase, {
          column,
          parent: { key: issue.key, statusCategory: issue.statusCategory },
          designReady: phase === 'selftest' || step === 'P7' || ranPlan.has(issue.key),
        })
        : reviewProposalsFor(issue, column, {
          parent: reviewParent && issuesByKey.get(reviewParent),
          siblings: (reviewSubs.get(reviewParent) || []).filter((s) => s.key !== issue.key),
        }),
      next: extra.next || null,
      skill: extra.skill || null,
      mode: extra.mode || null,
      target: extra.target || null,
      findings: extra.findings || null,
      size: extra.size || null,
      urgent: !!extra.urgent,
      blocked: !!extra.blocked,
      since: extra.ts || null,
      repo: extra.repo || null,
      url: safeUrl(issue.url) || (jiraBase ? `${jiraBase.replace(/\/$/, '')}/browse/${issue.key}` : null),
      docs: baLinks(issue.description),
      cwd: lastCwd.get(issue.key) || null,
      oe: hours(issue.oe),
      remaining: hours(issue.remaining),
      logged: hours(issue.logged),
      loggedTotal: hours(issue.loggedTotal),
      due: issue.due || null,
      start: issue.start || null,
      analyzerSize: (analyzerSize.get(issue.key) || {}).size || null,
    });
  }

  sortCards(cards);
  return { sprint, columns: COLUMNS, cards, wip: wipState(cards, wip) };
}

// Phase sub-tasks of one card -> [{ id, label, key, title, statusCategory, url, oe, remaining, logged }] in phase order.
function phaseList(subs, phaseDefs, { jiraBase, hours }) {
  const order = (id) => phaseDefs.findIndex((p) => p.id === id);
  return subs
    .slice()
    .sort((a, b) => order(a.phase.id) - order(b.phase.id) || a.issue.key.localeCompare(b.issue.key, undefined, { numeric: true }))
    .map(({ phase, issue }) => ({
      id: phase.id,
      label: phase.label,
      key: issue.key,
      title: issue.summary,
      statusCategory: issue.statusCategory,
      url: safeUrl(issue.url) || (jiraBase ? `${jiraBase.replace(/\/$/, '')}/browse/${issue.key}` : null),
      oe: hours(issue.oe),
      remaining: hours(issue.remaining),
      logged: hours(issue.logged),
    }));
}

// The phase the card is in: the started action's phase when it is newer than the step (and has a sub-task),
// else the step's phase when that has a sub-task, else the first one In Progress.
function pickPhase(step, phases, { action, actionNewer } = {}) {
  const fromAction = actionNewer && ACTION_PHASE[action];
  if (fromAction && phases.some((p) => p.id === fromAction)) return fromAction;
  const fromStep = step && STEP_PHASE[step];
  if (fromStep && phases.some((p) => p.id === fromStep)) return fromStep;
  const active = phases.find((p) => p.statusCategory === 'indeterminate');
  return active ? active.id : null;
}

// Display only: the current phase's sub-task is not started, or an earlier phase is not Done yet.
function phaseHint(phases, phase) {
  if (!phase) return null;
  const idx = phases.findIndex((p) => p.id === phase);
  const cur = phases[idx];
  if (cur.statusCategory === 'new') return `${cur.label} chưa In Progress trên Jira`;
  const earlier = phases.slice(0, idx).find((p) => p.statusCategory !== 'done');
  return earlier ? `${earlier.label} chưa Done trên Jira` : null;
}

// Review sub-task summary -> which review it is. Task cards have no review kind (null).
const reviewKindOf = (summary) => (/design/i.test(summary || '') ? 'design' : 'code');

// Status changes of a review card (applied only after the user confirms). `parent` is the raw Task Review issue (or undefined),
// `siblings` the other review sub-tasks of that parent (raw issues).
// - column todo: nothing. Column done: the sub-task -> done; the parent -> done once every sibling is done.
// - any other column: the sub-task still To Do -> indeterminate; the parent still To Do -> indeterminate.
function reviewProposalsFor(review, column, { parent, siblings }) {
  const parentLabel = 'Task Review (cha)';
  if (column === 'todo') return [];
  if (column === 'done') {
    const out = [];
    if (review.statusCategory !== 'done') out.push({ issue: review.key, label: review.summary, to: 'done' });
    if (parent && parent.statusCategory !== 'done' && siblings.every((s) => s.statusCategory === 'done')) out.push({ issue: parent.key, label: parentLabel, to: 'done' });
    return out;
  }
  const out = [];
  if (review.statusCategory === 'new') out.push({ issue: review.key, label: review.summary, to: 'indeterminate' });
  if (parent && parent.statusCategory === 'new') out.push({ issue: parent.key, label: parentLabel, to: 'indeterminate' });
  return out;
}

// Status changes the board proposes (applied only after the user confirms). Task cards only: `parent` is { key, statusCategory }.
// - column 'done' (moved by hand, or Jira says Done): every open phase and the parent -> done.
// - else with a current phase: earlier phases not Done -> done (Design only when designReady: the design review is over);
//   the current phase still To Do -> indeterminate; the parent still To Do -> indeterminate (last).
// [] without a current phase, unless the column is done.
function proposalsFor(phases, phase, { column, parent, designReady } = {}) {
  const parentItem = (to) => (parent && parent.statusCategory !== 'done' ? [{ issue: parent.key, label: 'Task (cha)', to }] : []);
  if (column === 'done') {
    return [
      ...phases.filter((p) => p.statusCategory !== 'done').map((p) => ({ issue: p.key, label: p.label, to: 'done' })),
      ...parentItem('done'),
    ];
  }
  if (!phase) return [];
  const idx = phases.findIndex((p) => p.id === phase);
  const cur = phases[idx];
  const out = phases.slice(0, idx)
    .filter((p) => p.statusCategory !== 'done' && (p.id !== 'design' || designReady))
    .map((p) => ({ issue: p.key, label: p.label, to: 'done' }));
  if (cur.statusCategory === 'new') out.push({ issue: cur.key, label: cur.label, to: 'indeterminate' });
  if (parent && parent.statusCategory === 'new') out.push(...parentItem('indeterminate'));
  return out;
}

// Only http(s) links: a javascript: or data: URL from the sprint file must never reach an href.
const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);

function wipState(cards, { limit, reviewLimit }) {
  const inWip = cards.filter((c) => WIP_COLUMNS.has(c.column));
  const reviews = inWip.filter((c) => c.type === 'review').length;
  return { slots: inWip.length, reviews, limit, reviewLimit, over: inWip.length > limit || reviews > reviewLimit };
}

// Can `card` be moved to column `to` by hand? Moves inside the WIP area are always fine.
function canMove(board, key, to) {
  if (!COLUMNS.includes(to)) return { ok: false, reason: `Cột không tồn tại: ${to}` };
  const card = board.cards.find((c) => c.key === key);
  if (!card) return { ok: false, reason: `Không có thẻ ${key}` };
  if (!WIP_COLUMNS.has(to) || WIP_COLUMNS.has(card.column)) return { ok: true };
  const { slots, reviews, limit, reviewLimit } = board.wip;
  if (slots >= limit) return { ok: false, reason: `Đã đủ ${limit} slot. Xong hoặc chuyển 1 việc sang "Chờ người khác" trước.` };
  if (card.type === 'review' && reviews >= reviewLimit) return { ok: false, reason: `Đã có ${reviewLimit} review đang mở. Tối đa ${reviewLimit} review cùng lúc.` };
  return { ok: true };
}

// Priority inside "Chờ bạn": blocked/permission > approvals > the rest; then longest waiting.
const APPROVALS = new Set(['P2', 'P3', 'P4', 'P7', 'P8', 'R1', 'R3']);
function priority(card) {
  if (card.blocked || card.urgent) return 0;
  if (APPROVALS.has(card.step)) return 1;
  return 2;
}

function sortCards(cards) {
  cards.sort((a, b) => {
    if (a.column === 'you' && b.column === 'you' && priority(a) !== priority(b)) return priority(a) - priority(b);
    if (a.since && b.since && a.since !== b.since) return a.since < b.since ? -1 : 1;
    return a.key.localeCompare(b.key, undefined, { numeric: true });
  });
}

// Confluence page URLs in a Jira text (wiki string or ADF JSON), deduped, in order of appearance.
// `\` is excluded so an escaped newline (`\n`) in the ADF JSON ends the URL.
function confluenceUrls(description) {
  if (!description) return [];
  const text = typeof description === 'string' ? description : JSON.stringify(description);
  const found = (text.match(/https?:\/\/[^\s/"'<>|\]\[()\\]+\/wiki\/[^\s"'<>|\]\[()\\]+/gi) || []).map((u) => u.replace(/[.,;:!?]+$/, ''));
  return [...new Set(found)];
}

// Confluence page URLs in a Jira description -> [{label: 'BA' | 'BA n', href}].
function baLinks(description) {
  const urls = confluenceUrls(description);
  return urls.map((href, i) => ({ label: urls.length > 1 ? `BA ${i + 1}` : 'BA', href }));
}

// A doc is stale when its first line `<!-- based-on: analysis.md@<sha>, … -->` names an input
// whose newest commit is no longer that sha (docs/09-context-and-versioning.md §2.7).
// No such line, an unknown input, or no history -> null (never warn by guess).
// The board rebuilds state on every event: only the first line is read, never a whole long doc.
const BASED_ON_HEAD_BYTES = 4096;
function firstLineOf(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(BASED_ON_HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).toString('utf8').split(/\r?\n/, 1)[0];
  } finally {
    fs.closeSync(fd);
  }
}

function staleOf(dir, file) {
  let line;
  try {
    if (!file || file.includes('\0') || path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) return null;
    line = firstLineOf(path.join(dir, file));
  } catch {
    return null;
  }
  const m = /^<!--\s*based-on:\s*(.*?)\s*-->$/.exec(line);
  if (!m) return null;
  const stale = [];
  for (const part of m[1].split(',')) {
    const at = part.lastIndexOf('@');
    if (at < 1) continue;
    const input = part.slice(0, at).trim();
    const sha = part.slice(at + 1).trim();
    if (!input || !sha) continue;
    let head;
    try { head = headOf(dir, input); } catch { continue; }
    if (head && !head.startsWith(sha) && !stale.includes(input)) stale.push(input);
  }
  return stale.length ? `dựa trên ${stale.join(', ')} cũ` : null;
}

// Task key from a git branch name, e.g. feature/ABC-123-login -> ABC-123.
function taskKeyFromBranch(branch) {
  const m = /([A-Za-z][A-Za-z0-9]+-\d+)/.exec(branch || '');
  return m ? m[1].toUpperCase() : null;
}

module.exports = { COLUMNS, WIP_COLUMNS, PHASES, STEP_PHASE, ACTION_PHASE, STEP_LABELS, classify, phaseFor, parsePhases, columnFromEvent, buildBoard, proposalsFor, stallInfo, canMove, priority, taskKeyFromBranch, baLinks, confluenceUrls, staleOf };
