// Pure board logic: Jira issues + local events -> kanban columns, WIP rules, priority.
'use strict';

const COLUMNS = ['todo', 'ai', 'you', 'doing', 'others', 'done'];
const WIP_COLUMNS = new Set(['ai', 'you', 'doing']);

const DEFAULT_CLASSIFY = { reviewRegex: /review/i, parentReviewRegex: /^review/i, excludeRegex: /fix/i };

// Raw issue: { key, summary, subtask, statusCategory: 'new'|'indeterminate'|'done', parentKey?, url?, description?,
//   oe?, remaining?, logged? (seconds), due?, start? ('YYYY-MM-DD') }
// -> 'task' | 'review' | null (not shown on the board)
function classify(issue, opts = DEFAULT_CLASSIFY) {
  const excluded = opts.excludeRegex.test(issue.summary);
  if (issue.subtask) {
    // Only review sub-tasks become cards, and only once you moved them out of To Do yourself.
    const isReview = opts.reviewRegex.test(issue.summary) && !excluded;
    return isReview && issue.statusCategory !== 'new' ? 'review' : null;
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

// Display fields of a status line. Agents write free text; only accept step codes from the rebuild doc (P5, R3, X6...).
function statusFields(s) {
  const step = /^[PRX]\d{1,2}$/.test(s.step || '') ? s.step : null;
  return { step, next: s.next || null, skill: s.skill || null, mode: s.mode || null, findings: s.findings || null, size: s.size || null };
}

function buildBoard({ sprint, issues, events, classifyOpts, jiraBase, wip = { limit: 2, reviewLimit: 1 } }) {
  const lastByTask = new Map();
  const lastPrompt = new Map();
  const lastCwd = new Map();
  const lastStatus = new Map(); // task -> { fields, mtime }: newest status line seen, for Stops / run-ends without one
  // shortcut: events carry only the last status line of a run, so a chained run can miss the size; upgrade by reading status.jsonl.
  const analyzerSize = new Map(); // task -> { size, mtime }: from requirement-analyzer, kept after later skills
  for (let ev of events) {
    if (!ev || !ev.task || !ev.ts) continue;
    if (LEGACY_EVENTS[ev.event]) ev = { ...ev, event: LEGACY_EVENTS[ev.event] };
    if (ev.root || ev.cwd) lastCwd.set(ev.task, ev.root || ev.cwd); // repo root holds .agent-work; old hook events only have cwd
    if (ev.event === 'prompt' || ev.event === 'run-start') lastPrompt.set(ev.task, ev.ts);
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
      implied = { ...lastStatus.get(ev.task).fields, ...implied };
      if (ev.event === 'stop') implied.reason = ['AI đã dừng', implied.step, implied.next].filter(Boolean).join(' · ');
    }
    const prev = lastByTask.get(ev.task);
    // A non-urgent waiting notice right after a stop adds nothing; keep the richer stop details.
    if (ev.event === 'waiting' && !implied.urgent && prev && prev.column === 'you') continue;
    if (!prev || ev.ts >= prev.ts) lastByTask.set(ev.task, { ...implied, ts: ev.ts, repo: ev.repo || (prev && prev.repo) || null });
  }

  const hours = (s) => (s == null ? null : s / 3600);
  const cards = [];
  for (const issue of issues) {
    const type = classify(issue, classifyOpts);
    if (!type) continue;
    const local = lastByTask.get(issue.key);
    let column;
    let extra = {};
    if (issue.statusCategory === 'done') column = 'done';
    else if (local) { column = local.column; extra = local; }
    else column = issue.statusCategory === 'new' ? 'todo' : 'doing';
    cards.push({
      key: issue.key,
      title: issue.summary,
      type,
      column,
      reason: extra.reason || null,
      step: extra.step || null,
      next: extra.next || null,
      skill: extra.skill || null,
      mode: extra.mode || null,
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

// Priority inside "Chờ bạn": blocked/permission > fix review > approvals > the rest; then longest waiting.
const FIX_REVIEW = new Set(['P11', 'P12', 'P13']);
const APPROVALS = new Set(['P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'R1', 'R3']);
function priority(card) {
  if (card.blocked || card.urgent) return 0;
  if (FIX_REVIEW.has(card.step)) return 1;
  if (APPROVALS.has(card.step)) return 2;
  return 3;
}

function sortCards(cards) {
  cards.sort((a, b) => {
    if (a.column === 'you' && b.column === 'you' && priority(a) !== priority(b)) return priority(a) - priority(b);
    if (a.since && b.since && a.since !== b.since) return a.since < b.since ? -1 : 1;
    return a.key.localeCompare(b.key, undefined, { numeric: true });
  });
}

// Confluence page URLs in a Jira description (wiki string or ADF JSON) -> [{label: 'BA' | 'BA n', href}].
// `\` is excluded so an escaped newline (`\n`) in the ADF JSON ends the URL.
function baLinks(description) {
  if (!description) return [];
  const text = typeof description === 'string' ? description : JSON.stringify(description);
  const found = (text.match(/https?:\/\/[^\s/"'<>|\]\[()\\]+\/wiki\/[^\s"'<>|\]\[()\\]+/gi) || []).map((u) => u.replace(/[.,;:!?]+$/, ''));
  const urls = [...new Set(found)];
  return urls.map((href, i) => ({ label: urls.length > 1 ? `BA ${i + 1}` : 'BA', href }));
}

// Task key from a git branch name, e.g. feature/ABC-123-login -> ABC-123.
function taskKeyFromBranch(branch) {
  const m = /([A-Za-z][A-Za-z0-9]+-\d+)/.exec(branch || '');
  return m ? m[1].toUpperCase() : null;
}

module.exports = { COLUMNS, WIP_COLUMNS, classify, columnFromEvent, buildBoard, canMove, priority, taskKeyFromBranch, baLinks };
