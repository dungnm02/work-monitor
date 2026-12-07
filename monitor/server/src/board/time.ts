// Pure time math for the board: working days, per-card time badge, weekly capacity. Dates are 'YYYY-MM-DD' strings.
import { shouldPrompt, stepEnded } from '../../../shared/src/time.ts';

export { shouldPrompt, stepEnded };

// One worklog of the current user, as the board reads it: `started` keeps Jira's offset.
export type TimeWorklog = { started: string; minutes: number; comment?: string | null };

export type Level = 'plain' | 'info' | 'warn' | 'danger';

// Type aliases, not interfaces: a card's passthrough schema only accepts object types with an index signature.
export type Flag = {
  id: string;
  level: Level;
  text: string;
};

export type TimeBadge = {
  text: string;
  label: string;
  level: Level;
  flags: Flag[];
};

// A phase sub-task as the time math reads it.
export interface TimePhase {
  id?: string;
  label?: string;
  oe?: number | null;
  remaining?: number | null;
  logged?: number | null;
  // The current user's Jira worklogs since Monday; the card's draft subtracts them.
  myWorklogs?: ReadonlyArray<TimeWorklog | null> | null;
}

// Card fields the time math reads. Sprint dates are unknown: a malformed value is treated as no date.
export interface TimeCard {
  key?: string;
  title?: string;
  column?: string;
  phases?: ReadonlyArray<TimePhase | null> | null;
  oe?: number | null;
  remaining?: number | null;
  logged?: number | null;
  loggedTotal?: number | null;
  due?: unknown;
  start?: unknown;
  analyzed?: boolean;
  analyzerSize?: string | null;
  since?: string | null;
  // The current user's Jira worklogs since Monday; with the phases' worklogs they cut the draft.
  myWorklogs?: ReadonlyArray<TimeWorklog | null> | null;
  // Danger flags from outside the time math (a failed Jira write), shown on the same chip.
  flags?: ReadonlyArray<Flag | null> | null;
}

// A line of events.jsonl as the time math reads it.
export interface TimeEvent {
  event?: string;
  task?: string;
  ts?: string;
  date?: string;
  minutes?: number;
  remainingMinutes?: number;
  reason?: string;
  week?: string;
  days?: string[];
  outboxId?: string;
  marker?: string;
  id?: string;
  newId?: string;
}

// The parts of an events.jsonl line that close an outbox line (dismiss / retry).
export interface OutboxEventLike {
  event?: string;
  id?: unknown;
  newId?: unknown;
}

export interface OutboxFailureLike {
  id: string;
}

// Failures the user still has to act on: a dismissed or retried line is not shown again.
export function openFailures<F extends OutboxFailureLike>(failures: ReadonlyArray<F>, events: ReadonlyArray<OutboxEventLike | null>): F[] {
  const closed = new Set<string>();
  for (const ev of events) {
    if (!ev) continue;
    if ((ev.event === 'outbox-dismiss' || ev.event === 'outbox-retry') && typeof ev.id === 'string') closed.add(ev.id);
  }
  return failures.filter((f) => !closed.has(f.id));
}

// Outbox ids whose worklog must stay out of the draft subtraction: a failed line (also a dismissed one — the user
// chose to keep those hours in the draft) and every earlier attempt retried into a line that is still failed.
export function failedOutboxIds(failures: ReadonlyArray<OutboxFailureLike>, events: ReadonlyArray<OutboxEventLike | null>): Set<string> {
  const retried = new Set<string>();
  const parents = new Map<string, string[]>(); // newId -> ids it was retried from
  for (const ev of events) {
    if (!ev || ev.event !== 'outbox-retry' || typeof ev.id !== 'string' || typeof ev.newId !== 'string') continue;
    retried.add(ev.id);
    const list = parents.get(ev.newId) ?? [];
    list.push(ev.id);
    parents.set(ev.newId, list);
  }
  const restored = new Set(failures.filter((f) => !retried.has(f.id)).map((f) => f.id));
  for (const ev of events) if (ev && ev.event === 'outbox-dismiss' && typeof ev.id === 'string') restored.add(ev.id);
  const queue = [...restored];
  while (queue.length) {
    for (const old of parents.get(queue.pop() as string) ?? []) {
      if (!restored.has(old)) {
        restored.add(old);
        queue.push(old);
      }
    }
  }
  return restored;
}

export interface Calib {
  n: number;
  oe: number;
  actual: number;
  ratio: number;
}

const HOURS_PER_DAY = 5.6; // 8h × 70%
const SIZE_HOURS: Readonly<Record<string, number>> = { S: 4, M: 8, L: 16 };
const WEEKDAY_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WORKLOG_MARKER_RE = /wm:[0-9a-f]{8}/g;
const isDate = (s: unknown): s is string => typeof s === 'string' && DATE_RE.test(s);

const pad = (n: number) => String(n).padStart(2, '0');
const utc = (s: string) => { const [y = 0, m = 0, d = 0] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const dow = (s: string) => utc(s).getUTCDay();
const isWeekend = (s: string) => dow(s) === 0 || dow(s) === 6;
function addDays(s: string, n: number): string {
  const d = utc(s);
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
const round1 = (h: number) => +h.toFixed(1);
// Plain object lookup: a missing size (null) gives undefined.
const hoursForSize = (size: string | null | undefined): number | undefined => SIZE_HOURS[String(size)];

export function localDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Monday of the week containing `today`; Sat/Sun → the next Monday.
export function weekOf(today: string): string {
  const d = dow(today);
  return addDays(today, d === 0 ? 1 : d === 6 ? 2 : 1 - d);
}

export function weekDays(monday: string): string[] {
  return [0, 1, 2, 3, 4].map((i) => addDays(monday, i));
}

export function workingDays(from: string, to: string, daysOff: readonly string[] = []): number {
  if (!isDate(from) || !isDate(to)) return 0; // a malformed date would make the loop below never end
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (!isWeekend(d) && !daysOff.includes(d)) n++;
  return n;
}

// shortcut: only the current week's days off are known, so a due date in a later week only skips weekends; upgrade if days off are stored for more weeks.
const hoursLeft = (today: string, due: string, daysOff: readonly string[]) => workingDays(today, due, daysOff) * HOURS_PER_DAY;

const DONE_NO_LOG = 'Done chưa log giờ';

const phaseItems = (c: TimeCard): TimePhase[] => (c.phases ?? []).filter((p): p is TimePhase => !!p);

// Hours of one field over the phase sub-tasks: null until a sub-task has a value; a null then counts as 0.
function phaseSum(phases: readonly TimePhase[], pick: (p: TimePhase) => number | null | undefined): number | null {
  let sum: number | null = null;
  for (const p of phases) {
    const v = pick(p);
    if (v == null) continue;
    sum = (sum ?? 0) + v;
  }
  return sum;
}

// The current user's Jira worklogs of a card: its own plus every phase sub-task's.
export function cardWorklogs(card: TimeCard): TimeWorklog[] {
  const out: TimeWorklog[] = [];
  for (const w of card.myWorklogs ?? []) if (w) out.push(w);
  for (const p of phaseItems(card)) for (const w of p.myWorklogs ?? []) if (w) out.push(w);
  return out;
}

// Local started day of a Jira worklog; null when Jira sent a time that does not parse.
function worklogDate(w: TimeWorklog): string | null {
  const d = new Date(w.started);
  return Number.isNaN(d.getTime()) ? null : localDate(d);
}

// Minutes already logged on Jira for `date` over the given worklogs.
export function jiraMinutes(logs: ReadonlyArray<TimeWorklog>, date: string): number {
  let sum = 0;
  for (const w of logs) if (Number.isFinite(w.minutes) && worklogDate(w) === date) sum += w.minutes;
  return sum;
}

// Dedupe markers `wm:<8 hex>` in the Jira comments: those board worklogs reached Jira already.
function jiraMarkers(logs: ReadonlyArray<TimeWorklog>): Set<string> {
  const out = new Set<string>();
  for (const w of logs) for (const m of (w.comment ?? '').matchAll(WORKLOG_MARKER_RE)) out.add(m[0]);
  return out;
}

export type CardTotals = { oe: number | null; remaining: number | null; logged: number | null };

// The card's hours. A card with phase sub-tasks is only a container: every number is the sum over the phases and its
// own fields are ignored. Without phases its own fields count, loggedTotal (with sub-tasks) before logged.
export function cardTotals(card: TimeCard): CardTotals {
  const phases = phaseItems(card);
  if (phases.length) {
    return {
      oe: phaseSum(phases, (p) => p.oe),
      remaining: phaseSum(phases, (p) => p.remaining),
      // Logged: Jira's aggregate (parent + every sub-task) so a log on the parent still counts; else the phases' sum.
      logged: card.loggedTotal ?? phaseSum(phases, (p) => p.logged),
    };
  }
  return { oe: card.oe ?? null, remaining: card.remaining ?? null, logged: card.loggedTotal ?? card.logged ?? null };
}

// Per analyzer size: actual logged hours / OE over Done cards that have both.
// shortcut: only the cards the board sees (active sprint); persist Done snapshots if older sprints are needed.
export function calibration(cards: readonly TimeCard[]): Record<string, Calib> {
  const out: Record<string, Calib> = {};
  for (const c of cards) {
    const size = String(c.analyzerSize);
    const { oe, logged } = cardTotals(c);
    if (c.column !== 'done' || !((oe ?? 0) > 0) || !((logged ?? 0) > 0) || !hoursForSize(size)) continue;
    const s = (out[size] ??= { n: 0, oe: 0, actual: 0, ratio: 0 });
    s.n++; s.oe += oe ?? 0; s.actual += logged ?? 0;
  }
  for (const s of Object.values(out)) s.ratio = Math.round((s.actual / s.oe) * 10) / 10;
  return out;
}

// Plain-text estimate report for the user to paste: one line per task with an OE or logged time, raise reasons, calibration.
export function estimateReport(cards: readonly TimeCard[], events: ReadonlyArray<TimeEvent | null>, { sprint, today }: { sprint?: string | null; today: string }): string {
  const lines = [`Báo cáo estimate${sprint ? ` — ${sprint}` : ''} (${today})`, ''];
  for (const c of cards) {
    const { oe: oeField, remaining, logged } = cardTotals(c);
    const actual = logged ?? 0;
    const oe = oeField ?? 0;
    if (!(oe > 0) && !actual) continue;
    const done = c.column === 'done';
    // Done: what it took; open: logged + remaining as the forecast.
    const total = done ? actual : actual + (remaining ?? 0);
    const parts = [oe > 0 ? `OE ${round1(oe)}h` : 'chưa có OE', `đã log ${round1(actual)}h`];
    if (!done && remaining != null) parts.push(`còn ${round1(remaining)}h`);
    if (oe > 0) parts.push(`${total > oe ? '+' : ''}${Math.round((total / oe) * 100 - 100)}% so với OE`);
    lines.push(`- ${c.key} ${c.title}${done ? ' [Done]' : ''}: ${parts.join(' · ')}`);
    for (const ev of events) {
      if (ev && ev.event === 'worklog' && ev.task === c.key && ev.reason) lines.push(`  · ${ev.date}: tăng remaining lên ${round1(Number(ev.remainingMinutes) / 60)}h — ${ev.reason}`);
    }
  }
  if (lines.length === 2) lines.push('(chưa có task nào có OE hoặc giờ đã log)');
  const cal = calibration(cards);
  const sized = Object.keys(SIZE_HOURS).flatMap((size) => {
    const entry = cal[size];
    return entry ? [`${size} ${entry.ratio}× (${entry.n} task)`] : [];
  });
  if (sized.length) lines.push('', 'Thực tế / OE theo size: ' + sized.join(' · '));
  return lines.join('\n');
}

const LEVEL_RANK: Record<Level, number> = { plain: 0, info: 1, warn: 2, danger: 3 };

export function timeBadge(card: TimeCard, { today, daysOff = [], calib = {} }: { today: string; daysOff?: readonly string[]; calib?: Record<string, Calib> }): TimeBadge | null {
  // Flags from outside the time math come first: a failed Jira write outranks a warning about hours.
  const preset = (card.flags ?? []).filter((f): f is Flag => !!f);
  const { oe, remaining, logged } = cardTotals(card);
  if (card.column === 'done') {
    const flags = logged ? preset : [...preset, { id: 'done-no-log', level: 'warn' as const, text: DONE_NO_LOG }];
    if (!flags.length) return null;
    return { text: '', label: flags[0]?.text ?? '', level: flags[0]?.level ?? 'plain', flags };
  }
  const { analyzed } = card;
  const due = isDate(card.due) ? card.due : null; // a malformed date from the sprint file is treated as no date
  const start = isDate(card.start) ? card.start : null;
  if (oe == null && remaining == null && due == null && !analyzed && !preset.length) return null;
  const estimate = oe ?? 0;

  const flags: Flag[] = [...preset];
  const overdue = due != null && due < today;
  if (overdue) flags.push({ id: 'overdue', level: 'danger', text: 'quá hạn' });
  if (!overdue && due != null && remaining != null && remaining > hoursLeft(today, due, daysOff)) {
    flags.push({ id: 'will-miss', level: 'danger', text: 'không kịp hạn' });
  }
  const spent = (logged ?? 0) + (remaining ?? 0);
  if (estimate > 0 && spent > estimate) {
    const pct = Math.max(1, Math.round((spent / estimate) * 100 - 100)); // a tiny overrun must not read "+0%"
    flags.push({ id: 'over-estimate', level: 'warn', text: `vượt OE +${pct}%` });
  }
  if (remaining === 0) flags.push({ id: 'remaining-zero', level: 'warn', text: 'còn 0h — chưa Done?' });
  if (start != null && start <= today && card.column === 'todo') flags.push({ id: 'should-start', level: 'warn', text: 'lẽ ra đã bắt đầu' });
  if (analyzed) {
    // A phase with no OE is named so the user knows which sub-task to estimate; the generic hint is for a card with none.
    const phases = phaseItems(card);
    const missing = phases.filter((p) => !((p.oe ?? 0) > 0)).map((p) => p.label || p.id || '?');
    if (missing.length && missing.length < phases.length) {
      flags.push({ id: 'missing-oe', level: 'info', text: `thiếu OE: ${missing.join(', ')}` });
    } else if (!estimate) {
      const hint = hoursForSize(card.analyzerSize);
      const cal = calib[String(card.analyzerSize)];
      const seen = cal ? `; size ${card.analyzerSize} thực tế ${cal.ratio}× OE, ${cal.n} task` : '';
      flags.push({ id: 'missing-oe', level: 'info', text: hint ? `thiếu OE (gợi ý ~${hint}h${seen})` : 'thiếu OE' });
    }
  }
  if (due != null && (isWeekend(due) || daysOff.includes(due))) flags.push({ id: 'due-off-day', level: 'info', text: 'hạn rơi vào ngày nghỉ' });

  const hours = [remaining != null && `còn ${round1(remaining)}h`, estimate > 0 && `OE ${round1(estimate)}h`].filter(Boolean).join(' / ');
  const text = [hours, due != null && `hạn ${WEEKDAY_VI[dow(due)]}`].filter(Boolean).join(' · ');
  // Worst first (sort is stable, so the time flags keep their order): a warning from outside never hides a danger.
  flags.sort((x, y) => LEVEL_RANK[y.level] - LEVEL_RANK[x.level]);
  const label = [text, flags[0] && flags[0].text].filter(Boolean).join(' · ');
  return { text, label, level: flags[0]?.level ?? 'plain', flags };
}

export function capacity(
  cards: readonly TimeCard[],
  { today, daysOff = [], events = [], failedIds = new Set<string>() }: {
    today: string;
    daysOff?: readonly string[];
    // Board worklogs still waiting for their sync; a queued one is not in Jira yet, so it still counts.
    events?: ReadonlyArray<TimeEvent | null>;
    failedIds?: ReadonlySet<string>;
  },
) {
  const week = weekOf(today);
  const friday = addDays(week, 4);
  const sum = (list: readonly TimeCard[], f: 'oe' | 'remaining') => list.reduce((a, c) => a + (cardTotals(c)[f] ?? 0), 0);
  const hours = round1((5 - daysOff.length) * HOURS_PER_DAY);
  // "Đã log tuần này": my Jira worklogs of the week, plus the board's queued ones Jira does not have yet.
  // The worklogs' week (Monday on or before today, weekend included), not the planning week: on a weekend `week` is next week.
  const logMonday = mondayOnOrBefore(today);
  const weekDates = new Set([0, 1, 2, 3, 4, 5, 6].map((i) => addDays(logMonday, i)));
  const jira = cards.flatMap(cardWorklogs);
  let minutes = 0;
  for (const w of jira) {
    const d = worklogDate(w);
    if (d && weekDates.has(d) && Number.isFinite(w.minutes)) minutes += w.minutes;
  }
  const inJira = jiraMarkers(jira);
  for (const ev of events) {
    if (!ev || ev.event !== 'worklog' || typeof ev.date !== 'string' || !weekDates.has(ev.date)) continue;
    if (typeof ev.outboxId === 'string' && failedIds.has(ev.outboxId)) continue;
    if (typeof ev.marker === 'string' && inJira.has(ev.marker)) continue;
    minutes += Number(ev.minutes) || 0;
  }
  const logged = round1(minutes / 60);
  const remaining = round1(sum(cards.filter((c) => c.column !== 'done'), 'remaining'));
  // Load is read from remaining only (the user edits it during the week; a task carried over from an old sprint keeps
  // its full OE). OE stays as a reference figure, never warned on.
  const committed = round1(sum(cards, 'oe'));
  const left = round1(workingDays(today > week ? today : week, friday, daysOff) * HOURS_PER_DAY);
  const warnings: string[] = [];
  if (remaining > left) warnings.push('Còn lại vượt capacity còn lại tuần này');
  return { week, daysOff, hours, committed, logged, remaining, left, warnings };
}

// Events are append-only, so the last matching one is the newest.
export function daysOffFor(events: ReadonlyArray<TimeEvent | null>, monday: string): string[] {
  let days: string[] = [];
  for (const ev of events) if (ev && ev.event === 'days-off' && ev.week === monday && Array.isArray(ev.days)) days = ev.days;
  return days;
}

// null unless every item is a weekday of the week starting `monday`; else sorted and de-duplicated.
export function validDaysOff(days: unknown, monday: string): string[] | null {
  if (!Array.isArray(days)) return null;
  const allowed = weekDays(monday);
  const items: unknown[] = days;
  if (!items.every((d): d is string => typeof d === 'string' && DATE_RE.test(d) && allowed.includes(d))) return null;
  return [...new Set(items)].sort();
}

// Monday of the week containing `today`; Sat/Sun → the Monday before (unlike weekOf).
export const mondayOnOrBefore = (today: string): string => addDays(today, -((dow(today) + 6) % 7));

// Dates a worklog may be logged for: Monday of this week … today.
export function logDates(today: string): string[] {
  const out: string[] = [];
  for (let d = mondayOnOrBefore(today); d <= today; d = addDays(d, 1)) out.push(d);
  return out;
}

const GAP_MS = 30 * 60e3; // shortcut: fixed 30-min gap, make it configurable if users complain

// An event with a timestamp that parses; others cannot place a draft on a day.
type TimedEvent = TimeEvent & { ts: string };
const isTimed = (ev: TimeEvent | null): ev is TimedEvent => !!ev && Number.isFinite(Date.parse(ev.ts ?? ''));

// Board bookkeeping that carries a task but is not work; outbox-* lines have no task and are skipped by the same check.
const NOT_ACTIVITY = new Set(['worklog', 'transition', 'move', 'days-off']);

type ActivityEvent = TimedEvent & { task: string };
const isActivity = (ev: TimeEvent | null): ev is ActivityEvent =>
  isTimed(ev) && typeof ev.task === 'string' && ev.task !== '' && !NOT_ACTIVITY.has(ev.event ?? '') && !(ev.event ?? '').startsWith('outbox-');

// The day's activity events on one timeline, earliest first.
function dayTimeline(events: ReadonlyArray<TimeEvent | null>, date: string): ActivityEvent[] {
  return events.filter((ev): ev is ActivityEvent => isActivity(ev) && localDate(new Date(ev.ts)) === date).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

// Minutes per task on one local day's shared timeline: every gap ≤ 30 min between consecutive activity events belongs
// to the task of the earlier event, so two tasks active in parallel never count the same minutes twice.
export function dayActivity(events: ReadonlyArray<TimeEvent | null>, date: string): Map<string, number> {
  const minutes = new Map<string, number>();
  let prev: { at: number; task: string } | undefined;
  for (const ev of dayTimeline(events, date)) {
    const at = Date.parse(ev.ts);
    if (!minutes.has(ev.task)) minutes.set(ev.task, 0);
    if (prev && at - prev.at <= GAP_MS) minutes.set(prev.task, (minutes.get(prev.task) ?? 0) + (at - prev.at) / 60e3);
    prev = { at, task: ev.task };
  }
  return minutes;
}

// Draft hours for (key, date): the task's minutes on the shared day timeline, minus what is already logged that day on
// Jira — the user's worklogs on the card and its sub-tasks — and the board worklogs Jira does not have yet (no marker).
// A worklog whose outbox line failed (and is not retried) did not reach Jira: its minutes stay in the draft.
export function draftHours(
  events: ReadonlyArray<TimeEvent | null>,
  key: string,
  date: string,
  failedIds: ReadonlySet<string> = new Set(),
  jiraLogs: ReadonlyArray<TimeWorklog> = [],
): { hours: number; started: string | null } {
  const minutes = dayActivity(events, date).get(key) ?? 0;
  const failedLog = (ev: TimeEvent) => typeof ev.outboxId === 'string' && failedIds.has(ev.outboxId);
  const logs = events.filter((ev): ev is TimeEvent => !!ev && ev.event === 'worklog' && ev.task === key && ev.date === date && !failedLog(ev));
  // Jira counts its worklog; a board event whose marker is already there would subtract the same time twice.
  const inJira = jiraMarkers(jiraLogs);
  const queued = logs.filter((ev) => typeof ev.marker !== 'string' || !inJira.has(ev.marker));
  const already = jiraMinutes(jiraLogs, date) + queued.reduce((a, ev) => a + (Number(ev.minutes) || 0), 0);
  const hours = Math.round(Math.max(0, minutes / 60 - already / 60) * 4) / 4;
  const counted = dayTimeline(events, date).filter((ev) => ev.task === key);
  const lastLog = logs.filter(isTimed).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)).pop();
  let started: string | null = counted[0]?.ts ?? null;
  if (lastLog) {
    const after = counted.find((ev) => Date.parse(ev.ts) > Date.parse(lastLog.ts));
    // a log made on a later day than its `date` must not move `started` to that later day
    started = after ? after.ts : localDate(new Date(lastLog.ts)) === date ? lastLog.ts : started;
  }
  return { hours, started };
}

export interface DayDraft {
  key: string;
  title: string;
  hours: number;
  started: string | null;
  // Hours already on Jira for that day over the card and its phase sub-tasks.
  jiraHours: number;
}

export interface DayDrafts {
  items: DayDraft[];
  // A guard: the drafts are shares of one day timeline, so they cannot add up to more than the active wall-clock time.
  warning?: string;
}

const DAY_DRAFTS_OVER_WARNING = 'Tổng nháp vượt thời gian hoạt động trong ngày';

// The day's draft per sprint card (cards = the board's), only cards with hours; earliest start first.
export function dayDrafts(
  events: ReadonlyArray<TimeEvent | null>,
  date: string,
  cards: ReadonlyArray<TimeCard & { key: string; title: string }>,
  failedIds: ReadonlySet<string> = new Set(),
): DayDrafts {
  const items: DayDraft[] = [];
  for (const c of cards) {
    const jira = cardWorklogs(c);
    const { hours, started } = draftHours(events, c.key, date, failedIds, jira);
    if (hours > 0) items.push({ key: c.key, title: c.title, hours, started, jiraHours: round1(jiraMinutes(jira, date) / 60) });
  }
  items.sort((a, b) => Date.parse(a.started ?? '') - Date.parse(b.started ?? ''));
  const active = [...dayActivity(events, date).values()].reduce((a, m) => a + m, 0);
  const drafted = items.reduce((a, d) => a + d.hours * 60, 0);
  // Each row rounds to 0.25 h, so it may gain up to 7.5 min without anything being counted twice.
  return { items, ...(drafted > active + 7.5 * items.length && { warning: DAY_DRAFTS_OVER_WARNING }) };
}

// Jira worklog `started`: local time with a ±hhmm offset, e.g. 2026-11-29T09:00:00.000+0700.
export function jiraStarted(d: Date): string {
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  return `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.000${off >= 0 ? '+' : '-'}${pad(Math.floor(a / 60))}${pad(a % 60)}`;
}

export { DATE_RE, HOURS_PER_DAY, SIZE_HOURS };
