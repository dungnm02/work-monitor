// Jira: board moves, sub-task transitions, worklogs (the day's draft and the log itself), and the sprint refresh.
import crypto from 'node:crypto';
import type { Card } from '../../../shared/src/state.ts';
import { canMove } from '../board/board.ts';
import { cardWorklogs, DATE_RE, dayDrafts, draftHours, jiraStarted, localDate, logDates } from '../board/time.ts';
import { appendEvent, readEvents } from '../../../lib/events.js';
import { KEY_RE } from '../runner/actions.ts';
import { DATE_REASON, HOURS_REASON, KEY_REASON, MoveBody, OutboxBody, REMAINING_REASON, SUB_TASK_REASON, TransitionBody, WaitBody, WorklogBody } from '../../../shared/src/api.ts';
import { getRoute, messageOf, postRoute, send, type Ctx, type Route } from '../http/router.ts';

const WORKLOG_EVENT_WARNING = 'Đã log vào Jira, nhưng không ghi được event — nháp có thể bị trùng';
const TRANSITION_EVENT_WARNING = 'Đã cập nhật Jira, nhưng không ghi được event';
const OUTBOX_EVENT_WARNING = 'Đã xếp hàng lại, nhưng không ghi được event — tải lại trang';
const OUTBOX_UNKNOWN = 'Không có việc Jira lỗi với mã này';
const COMMENT_MAX = 4000;

type WorklogTarget = { reason: string } | { card: Card; dates: string[] };

// Shared by the worklog draft and the worklog POST: { card, dates } or { reason }.
function worklogTarget(ctx: Ctx, key: string, date: string): WorklogTarget {
  const dates = logDates(localDate(new Date()));
  if (!KEY_RE.test(key)) return { reason: KEY_REASON };
  const card = ctx.monitor.state().cards.find((c) => c.key === key);
  if (!card) return { reason: `Không có thẻ ${key}` };
  if (!dates.includes(date)) return { reason: DATE_REASON };
  return { card, dates };
}

// Log targets of a card: the card itself (Task cha), then its phase sub-tasks. The default is the current phase's sub-task.
function worklogTargets(card: Card) {
  // The Jira status when the card has one; the column only guesses it for a card without a statusCategory.
  const guess = card.column === 'done' ? 'done' : card.column === 'todo' ? 'new' : 'indeterminate';
  const parent = { key: card.key, label: 'Task (cha)', statusCategory: card.statusCategory || guess, oe: card.oe, logged: card.logged, remaining: card.remaining };
  const phases = (card.phases || []).map((p) => ({ key: p.key, label: p.label, statusCategory: p.statusCategory, oe: p.oe, logged: p.logged, remaining: p.remaining }));
  const current = (card.phases || []).find((p) => p.id === card.phase);
  return { targets: [parent, ...phases], target: current ? current.key : card.key };
}

async function logWork(ctx: Ctx, b: WorklogBody): Promise<[number, unknown]> {
  const { monitor, config } = ctx;
  const t = worklogTarget(ctx, b.key, b.date);
  if ('reason' in t) return [400, { ok: false, reason: t.reason }];
  const targets = worklogTargets(t.card).targets;
  const target = b.target ?? t.card.key;
  const chosen = targets.find((x) => x.key === target);
  if (!chosen) return [400, { ok: false, reason: SUB_TASK_REASON }];
  const hours = b.hours;
  const minutes = Math.round(hours * 60);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 12 || minutes < 1) return [400, { ok: false, reason: HOURS_REASON }];
  let remainingMinutes: number | null = null;
  if (b.remaining != null && b.remaining !== '') {
    if (b.remaining < 0 || b.remaining > 999) return [400, { ok: false, reason: REMAINING_REASON }];
    remainingMinutes = Math.round(b.remaining * 60);
  }
  const comment = (b.comment || '').trim();
  if (comment.length > COMMENT_MAX) return [400, { ok: false, reason: 'Comment dài quá 4000 ký tự' }];
  const draft = draftHours(readEvents(config.eventsPath), b.key, b.date, monitor.failedOutboxIds(), cardWorklogs(t.card));
  // No events: 09:00 that day, but never in the future (Jira's handling of a future start is unverified).
  const started = jiraStarted(draft.started ? new Date(draft.started) : new Date(Math.min(new Date(`${b.date}T09:00:00`).getTime(), Date.now())));
  // Marker from what is being logged: pressing Log again after a lost reply (502) makes the same marker, so the adapter
  // finds the first attempt in Jira and does not log twice. A real second log differs: the draft's start moves past
  // the board's last log. An outbox retry keeps the queued marker.
  const marker = `wm:${crypto.createHash('sha256').update([target, b.date, minutes, draft.started ?? '-'].join('|')).digest('hex').slice(0, 8)}`;
  let outboxId: string | undefined;
  try {
    outboxId = await monitor.adapter.logWork(target, { minutes, started, comment, remainingMinutes, marker });
  } catch (e) {
    return [502, { ok: false, reason: messageOf(e) }]; // no retry, no event
  }
  let warning: string | undefined;
  // The time is already in Jira: an error status here would invite a second log.
  // Remaining set above what Jira's auto-decrease would leave = a raise; its comment is the reason for the estimate report.
  const before = chosen.remaining;
  const raised = remainingMinutes != null && before != null && remainingMinutes > Math.max(0, Math.round(before * 60) - minutes);
  const ev = { source: 'board', event: 'worklog', task: b.key, ...(target !== b.key && { issue: target }), date: b.date, minutes, marker, ...(remainingMinutes != null && { remainingMinutes }), ...(outboxId && { outboxId }), ...(raised && { reason: comment || '(không ghi lý do)' }) };
  try { appendEvent(ev, config.eventsPath); } catch { warning = WORKLOG_EVENT_WARNING; }
  // Not awaited: the reply does not wait for Jira paging; the SSE update carries the refresh.
  monitor.pollJira().catch((e) => console.error('pollJira failed:', e));
  if (monitor.adapter.name === 'agent') return [200, { ok: true, queued: true, ...(warning && { warning }) }];
  return [200, warning ? { ok: true, warning } : { ok: true }];
}

// Confirmed sub-task status changes: items = [{ issue, to }], each issue a phase sub-task of the card.
// Applied one by one; a failed item does not stop the rest. Partial failure is 200 with ok:false and per-item results.
async function transitionIssues(ctx: Ctx, b: TransitionBody): Promise<[number, unknown]> {
  const { monitor, config } = ctx;
  if (!KEY_RE.test(b.key)) return [400, { ok: false, reason: KEY_REASON }];
  const card = monitor.state().cards.find((c) => c.key === b.key);
  if (!card) return [400, { ok: false, reason: `Không có thẻ ${b.key}` }];
  // The card's phase sub-tasks, and its own key when it is a task (the parent: the Implement flow proposes it too).
  const subs = new Set((card.phases || []).map((p) => p.key));
  if (card.type === 'task') subs.add(card.key);
  // A review card proposes its own status and the status of its Task Review parent.
  if (card.type === 'review') {
    subs.add(card.key);
    if (card.parentKey) subs.add(card.parentKey);
  }
  if (b.items.some((it) => !subs.has(it.issue))) return [400, { ok: false, reason: SUB_TASK_REASON }];
  const results: { issue: string; ok: boolean; skipped?: string; error?: string }[] = [];
  const queued = monitor.pendingTransitions();
  let warning: string | undefined;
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
    let outboxId: string | undefined;
    try {
      outboxId = await monitor.adapter.transition(it.issue, it.to);
    } catch (e) {
      results.push({ issue: it.issue, ok: false, error: messageOf(e) });
      continue;
    }
    results.push({ issue: it.issue, ok: true });
    try { appendEvent({ source: 'board', event: 'transition', task: b.key, issue: it.issue, to: it.to, ...(outboxId && { outboxId }) }, config.eventsPath); } catch { warning = TRANSITION_EVENT_WARNING; }
    // A Done review with an unread or unverified hunk only warns: the human may close it on purpose (docs/13 §5.4 C).
    if (it.issue === card.key && it.to === 'done' && card.coverage && !card.coverage.complete) {
      const coverageWarning = `Sổ phủ chưa đủ: ${card.coverage.line}`;
      warning = warning ? `${warning} · ${coverageWarning}` : coverageWarning;
    }
  }
  // Not awaited: the SSE update carries the new statuses, as with worklogs.
  monitor.pollJira().catch((e) => console.error('pollJira failed:', e));
  const ok = results.every((r) => r.ok);
  return [200, { ok, results, queued: monitor.adapter.name === 'agent', ...(warning && { warning }) }];
}

export const jiraRoutes: Route[] = [
  postRoute('/api/move', MoveBody, ({ res, monitor, config }, body) => {
    const check = canMove(monitor.state(), body.key, body.column);
    if (!check.ok) return send(res, 409, check);
    appendEvent({ source: 'board', event: 'move', task: body.key, column: body.column }, config.eventsPath);
    monitor.broadcast();
    return send(res, 200, { ok: true });
  }),
  // Mark a card waiting for someone else (it frees its WIP slot) or stop waiting.
  postRoute('/api/wait', WaitBody, ({ res, monitor, config }, body) => {
    if (!monitor.state().cards.some((c) => c.key === body.key)) return send(res, 404, { ok: false, reason: `Không có thẻ ${body.key}` });
    const reason = body.reason || 'Chờ người khác';
    appendEvent({ source: 'board', event: 'wait', task: body.key, on: body.on, ...(body.on && { reason }) }, config.eventsPath);
    monitor.broadcast();
    return send(res, 200, { ok: true });
  }),
  getRoute('/api/worklog-draft', (ctx) => {
    const { res, url, monitor, config } = ctx;
    const key = url.searchParams.get('key') || '';
    const date = url.searchParams.get('date') || localDate(new Date());
    const t = worklogTarget(ctx, key, date);
    if ('reason' in t) return send(res, 400, { ok: false, reason: t.reason });
    const { hours, started } = draftHours(readEvents(config.eventsPath), key, date, monitor.failedOutboxIds(), cardWorklogs(t.card));
    const { oe, logged, loggedTotal, remaining } = t.card;
    const { targets, target } = worklogTargets(t.card);
    return send(res, 200, { ok: true, key, date, dates: t.dates, hours, started, oe, logged, loggedTotal, remaining, targets, target });
  }),
  getRoute('/api/worklog-day', ({ res, url, monitor, config }) => {
    const date = url.searchParams.get('date') || localDate(new Date());
    if (!DATE_RE.test(date)) return send(res, 400, { ok: false, reason: 'Ngày không hợp lệ (YYYY-MM-DD)' });
    return send(res, 200, { date, ...dayDrafts(readEvents(config.eventsPath), date, monitor.state().cards, monitor.failedOutboxIds()) });
  }),
  postRoute('/api/worklog', WorklogBody, async (ctx, body) => {
    const [code, out] = await logWork(ctx, body);
    return send(ctx.res, code, out);
  }),
  postRoute('/api/transition', TransitionBody, async (ctx, body) => {
    const [code, out] = await transitionIssues(ctx, body);
    return send(ctx.res, code, out);
  }),
  // A failed queued write: queue the same payload again under a new id, or stop showing it. Only open failures qualify.
  postRoute('/api/outbox/retry', OutboxBody, ({ res, monitor, config }, body) => {
    if (!monitor.outboxFailures().some((f) => f.id === body.id)) return send(res, 404, { ok: false, reason: OUTBOX_UNKNOWN });
    const newId = monitor.adapter.retry ? monitor.adapter.retry(body.id) : null;
    if (!newId) return send(res, 404, { ok: false, reason: OUTBOX_UNKNOWN });
    let warning: string | undefined;
    try {
      appendEvent({ source: 'board', event: 'outbox-retry', id: body.id, newId }, config.eventsPath);
    } catch {
      warning = OUTBOX_EVENT_WARNING;
    }
    monitor.broadcast();
    return send(res, 200, { ok: true, id: body.id, newId, ...(warning && { warning }) });
  }),
  postRoute('/api/outbox/dismiss', OutboxBody, ({ res, monitor, config }, body) => {
    if (!monitor.outboxFailures().some((f) => f.id === body.id)) return send(res, 404, { ok: false, reason: OUTBOX_UNKNOWN });
    try {
      appendEvent({ source: 'board', event: 'outbox-dismiss', id: body.id }, config.eventsPath);
    } catch (e) {
      return send(res, 500, { ok: false, reason: messageOf(e) });
    }
    monitor.broadcast();
    return send(res, 200, { ok: true });
  }),
  // The body is not read: a refresh needs no fields.
  {
    method: 'POST',
    match: '/api/refresh',
    run: async ({ res, monitor }) => {
      if (monitor.adapter.sync) {
        const started = monitor.adapter.sync();
        monitor.broadcast(true);
        // Not started and not running: the sync was refused (e.g. the harness cannot grant the Jira tools).
        const st = monitor.adapter.syncState?.();
        if (!started && st && !st.syncing) return send(res, 200, { ok: false, reason: st.syncError || 'Không bắt đầu được đồng bộ' });
        return send(res, 200, { ok: true, syncing: true, started });
      }
      await monitor.pollJira();
      const error = monitor.jiraError();
      return send(res, 200, error ? { ok: false, reason: error } : { ok: true });
    },
  },
];
