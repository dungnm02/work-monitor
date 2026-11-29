// Pure time math for the board: working days, per-card time badge, weekly capacity. Dates are 'YYYY-MM-DD' strings.
'use strict';

const HOURS_PER_DAY = 5.6; // 8h × 70%
const SIZE_HOURS = { S: 4, M: 8, L: 16 };
const WEEKDAY_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (!isWeekend(d) && !daysOff.includes(d)) n++;
  return n;
}

// shortcut: only the current week's days off are known, so a due date in a later week only skips weekends; upgrade if days off are stored for more weeks.
const hoursLeft = (today, due, daysOff) => workingDays(today, due, daysOff) * HOURS_PER_DAY;

function timeBadge(card, { today, daysOff = [] }) {
  if (card.column === 'done') return null;
  const { oe, remaining, logged, due, start, analyzed } = card;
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
    flags.push({ id: 'missing-oe', level: 'info', text: hint ? `thiếu OE (gợi ý ~${hint}h)` : 'thiếu OE' });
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

module.exports = { HOURS_PER_DAY, SIZE_HOURS, localDate, weekOf, weekDays, workingDays, timeBadge, capacity, daysOffFor, validDaysOff };
