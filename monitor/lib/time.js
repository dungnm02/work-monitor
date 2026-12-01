// Pure time math for the board: working days, per-card time badge, weekly capacity. Dates are 'YYYY-MM-DD' strings.
'use strict';

const HOURS_PER_DAY = 5.6; // 8h × 70%
const SIZE_HOURS = { S: 4, M: 8, L: 16 };
const WEEKDAY_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s) => typeof s === 'string' && DATE_RE.test(s);

const pad = (n) => String(n).padStart(2, '0');
const utc = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const dow = (s) => utc(s).getUTCDay();
const isWeekend = (s) => dow(s) === 0 || dow(s) === 6;
function addDays(s, n) {
  const d = utc(s);
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
const round1 = (h) => +h.toFixed(1);

function localDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Monday of the week containing `today`; Sat/Sun → the next Monday.
function weekOf(today) {
  const d = dow(today);
  return addDays(today, d === 0 ? 1 : d === 6 ? 2 : 1 - d);
}

function weekDays(monday) {
  return [0, 1, 2, 3, 4].map((i) => addDays(monday, i));
}

function workingDays(from, to, daysOff = []) {
  if (!isDate(from) || !isDate(to)) return 0; // a malformed date would make the loop below never end
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (!isWeekend(d) && !daysOff.includes(d)) n++;
  return n;
}

// shortcut: only the current week's days off are known, so a due date in a later week only skips weekends; upgrade if days off are stored for more weeks.
const hoursLeft = (today, due, daysOff) => workingDays(today, due, daysOff) * HOURS_PER_DAY;

const DONE_NO_LOG = 'Done chưa log giờ';

const actualOf = (c) => c.loggedTotal ?? c.logged ?? 0;

// Per analyzer size: actual logged hours / OE over Done cards that have both.
// shortcut: only the cards the board sees (active sprint); persist Done snapshots if older sprints are needed.
function calibration(cards) {
  const out = {};
  for (const c of cards) {
    if (c.column !== 'done' || !(c.oe > 0) || !(actualOf(c) > 0) || !SIZE_HOURS[c.analyzerSize]) continue;
    const s = (out[c.analyzerSize] ||= { n: 0, oe: 0, actual: 0 });
    s.n++; s.oe += c.oe; s.actual += actualOf(c);
  }
  for (const s of Object.values(out)) s.ratio = Math.round((s.actual / s.oe) * 10) / 10;
  return out;
}

// Plain-text estimate report for the user to paste: one line per task with an OE or logged time, raise reasons, calibration.
function estimateReport(cards, events, { sprint, today }) {
  const lines = [`Báo cáo estimate${sprint ? ` — ${sprint}` : ''} (${today})`, ''];
  for (const c of cards) {
    const actual = actualOf(c);
    if (!(c.oe > 0) && !actual) continue;
    const done = c.column === 'done';
    // Done: what it took; open: logged + remaining as the forecast.
    const total = done ? actual : actual + (c.remaining ?? 0);
    const parts = [c.oe > 0 ? `OE ${round1(c.oe)}h` : 'chưa có OE', `đã log ${round1(actual)}h`];
    if (!done && c.remaining != null) parts.push(`còn ${round1(c.remaining)}h`);
    if (c.oe > 0) parts.push(`${total > c.oe ? '+' : ''}${Math.round((total / c.oe) * 100 - 100)}% so với OE`);
    lines.push(`- ${c.key} ${c.title}${done ? ' [Done]' : ''}: ${parts.join(' · ')}`);
    for (const ev of events) {
      if (ev && ev.event === 'worklog' && ev.task === c.key && ev.reason) lines.push(`  · ${ev.date}: tăng remaining lên ${round1(ev.remainingMinutes / 60)}h — ${ev.reason}`);
    }
  }
  if (lines.length === 2) lines.push('(chưa có task nào có OE hoặc giờ đã log)');
  const cal = calibration(cards);
  const sizes = Object.keys(SIZE_HOURS).filter((k) => cal[k]);
  if (sizes.length) lines.push('', 'Thực tế / OE theo size: ' + sizes.map((k) => `${k} ${cal[k].ratio}× (${cal[k].n} task)`).join(' · '));
  return lines.join('\n');
}

function timeBadge(card, { today, daysOff = [], calib = {} }) {
  if (card.column === 'done') {
    return (card.loggedTotal ?? card.logged) ? null : { text: '', label: DONE_NO_LOG, level: 'warn', flags: [{ id: 'done-no-log', level: 'warn', text: DONE_NO_LOG }] };
  }
  const { oe, remaining, logged, analyzed } = card;
  const due = isDate(card.due) ? card.due : null; // a malformed date from the sprint file is treated as no date
  const start = isDate(card.start) ? card.start : null;
  if (oe == null && remaining == null && due == null && !analyzed) return null;

  const flags = [];
  const overdue = due != null && due < today;
  if (overdue) flags.push({ id: 'overdue', level: 'danger', text: 'quá hạn' });
  if (!overdue && due != null && remaining != null && remaining > hoursLeft(today, due, daysOff)) {
    flags.push({ id: 'will-miss', level: 'danger', text: 'không kịp hạn' });
  }
  const spent = (logged ?? 0) + (remaining ?? 0);
  if (oe > 0 && spent > oe) {
    const pct = Math.max(1, Math.round((spent / oe) * 100 - 100)); // a tiny overrun must not read "+0%"
    flags.push({ id: 'over-estimate', level: 'warn', text: `vượt OE +${pct}%` });
  }
  if (remaining === 0) flags.push({ id: 'remaining-zero', level: 'warn', text: 'còn 0h — chưa Done?' });
  if (start != null && start <= today && card.column === 'todo') flags.push({ id: 'should-start', level: 'warn', text: 'lẽ ra đã bắt đầu' });
  if (analyzed && !oe) {
    const hint = SIZE_HOURS[card.analyzerSize];
    const cal = calib[card.analyzerSize];
    const seen = cal ? `; size ${card.analyzerSize} thực tế ${cal.ratio}× OE, ${cal.n} task` : '';
    flags.push({ id: 'missing-oe', level: 'info', text: hint ? `thiếu OE (gợi ý ~${hint}h${seen})` : 'thiếu OE' });
  }
  if (due != null && (isWeekend(due) || daysOff.includes(due))) flags.push({ id: 'due-off-day', level: 'info', text: 'hạn rơi vào ngày nghỉ' });

  const hours = [remaining != null && `còn ${round1(remaining)}h`, oe > 0 && `OE ${round1(oe)}h`].filter(Boolean).join(' / ');
  const text = [hours, due != null && `hạn ${WEEKDAY_VI[dow(due)]}`].filter(Boolean).join(' · ');
  const label = [text, flags[0] && flags[0].text].filter(Boolean).join(' · ');
  return { text, label, level: flags.length ? flags[0].level : 'plain', flags };
}

function capacity(cards, { today, daysOff = [] }) {
  const week = weekOf(today);
  const friday = weekDays(week)[4];
  const sum = (list, f) => list.reduce((a, c) => a + (c[f] ?? 0), 0);
  const hours = round1((5 - daysOff.length) * HOURS_PER_DAY);
  const committed = round1(sum(cards, 'oe'));
  const logged = round1(sum(cards, 'logged'));
  const remaining = round1(sum(cards.filter((c) => c.column !== 'done'), 'remaining'));
  const left = round1(workingDays(today > week ? today : week, friday, daysOff) * HOURS_PER_DAY);
  const warnings = [];
  if (committed > hours) warnings.push('OE đã nhận vượt capacity');
  if (remaining > left) warnings.push('Còn lại vượt capacity còn lại tuần này');
  return { week, daysOff, hours, committed, logged, remaining, left, warnings };
}

// Events are append-only, so the last matching one is the newest.
function daysOffFor(events, monday) {
  let days = [];
  for (const ev of events) if (ev && ev.event === 'days-off' && ev.week === monday && Array.isArray(ev.days)) days = ev.days;
  return days;
}

// null unless every item is a weekday of the week starting `monday`; else sorted and de-duplicated.
function validDaysOff(days, monday) {
  if (!Array.isArray(days)) return null;
  const allowed = weekDays(monday);
  if (!days.every((d) => typeof d === 'string' && DATE_RE.test(d) && allowed.includes(d))) return null;
  return [...new Set(days)].sort();
}

// Monday of the week containing `today`; Sat/Sun → the Monday before (unlike weekOf).
const mondayOnOrBefore = (today) => addDays(today, -((dow(today) + 6) % 7));

// Dates a worklog may be logged for: Monday of this week … today.
function logDates(today) {
  const out = [];
  for (let d = mondayOnOrBefore(today); d <= today; d = addDays(d, 1)) out.push(d);
  return out;
}

const GAP_MS = 30 * 60e3; // shortcut: fixed 30-min gap, make it configurable if users complain

// Draft hours for (key, date): sum of event gaps ≤ 30 min, minus what the board already logged that day.
function draftHours(events, key, date) {
  const onDay = (ev) => ev && ev.task === key && Number.isFinite(Date.parse(ev.ts)) && localDate(new Date(ev.ts)) === date;
  const counted = events.filter((ev) => onDay(ev) && ev.event !== 'worklog').sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const logs = events.filter((ev) => ev && ev.event === 'worklog' && ev.task === key && ev.date === date);
  let worked = 0;
  for (let i = 1; i < counted.length; i++) {
    const d = Date.parse(counted[i].ts) - Date.parse(counted[i - 1].ts);
    if (d <= GAP_MS) worked += d;
  }
  const already = logs.reduce((a, ev) => a + (Number(ev.minutes) || 0), 0);
  const hours = Math.round(Math.max(0, worked / 3.6e6 - already / 60) * 4) / 4;
  const lastLog = logs.filter((ev) => Number.isFinite(Date.parse(ev.ts))).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)).pop();
  let started = counted.length ? counted[0].ts : null;
  if (lastLog) {
    const after = counted.find((ev) => Date.parse(ev.ts) > Date.parse(lastLog.ts));
    // a log made on a later day than its `date` must not move `started` to that later day
    started = after ? after.ts : localDate(new Date(lastLog.ts)) === date ? lastLog.ts : started;
  }
  return { hours, started };
}

// The day's draft per sprint card (cards = the board's), only cards with hours; earliest start first.
function dayDrafts(events, date, cards) {
  const items = [];
  for (const c of cards) {
    const { hours, started } = draftHours(events, c.key, date);
    if (hours > 0) items.push({ key: c.key, title: c.title, hours, started });
  }
  return items.sort((a, b) => Date.parse(a.started) - Date.parse(b.started));
}

// Jira worklog `started`: local time with a ±hhmm offset, e.g. 2026-11-29T09:00:00.000+0700.
function jiraStarted(d) {
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  return `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.000${off >= 0 ? '+' : '-'}${pad(Math.floor(a / 60))}${pad(a % 60)}`;
}

// stepEnded / shouldPrompt are injected into the page as source: keep them self-contained (no outer constants or helpers).
// shortcut: detects the usage limit by the reason text from board.columnFromEvent; add a card field if that text changes
function stepEnded(prevColumn, card) {
  if (prevColumn == null) return null;
  const id = `${card.key}|${card.since}`;
  if (prevColumn === 'ai' && (card.column === 'you' || card.column === 'others') && !card.urgent && !String(card.reason || '').startsWith('Hết quota')) return id;
  if (prevColumn !== 'done' && card.column === 'done') return id;
  return null;
}

function shouldPrompt(hours, dismissedAt) {
  return hours >= 0.25 && (dismissedAt == null || hours >= dismissedAt + 0.25);
}

module.exports = { DATE_RE, HOURS_PER_DAY, SIZE_HOURS, localDate, weekOf, weekDays, workingDays, timeBadge, calibration, estimateReport, capacity, daysOffFor, validDaysOff, mondayOnOrBefore, logDates, draftHours, dayDrafts, jiraStarted, stepEnded, shouldPrompt };
