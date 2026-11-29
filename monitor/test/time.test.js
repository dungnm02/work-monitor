'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { localDate, weekOf, weekDays, workingDays, timeBadge, capacity, daysOffFor, validDaysOff } = require('../lib/time');

// Week of Mon 2026-11-30 … Fri 2026-12-04. 2026-11-29 is a Sunday.
const MON = '2026-11-30';
const TODAY = '2026-12-01'; // Tue
const badge = (card, opts = {}) => timeBadge({ column: 'doing', oe: null, remaining: null, logged: null, due: null, start: null, analyzed: false, ...card }, { today: TODAY, daysOff: [], ...opts });
const ids = (b) => b.flags.map((f) => f.id);

test('weekOf: Mon → same day, Fri → that Monday, Sat/Sun → next Monday', () => {
  assert.equal(weekOf(MON), MON);
  assert.equal(weekOf('2026-12-04'), MON);
  assert.equal(weekOf('2026-11-28'), MON);
  assert.equal(weekOf('2026-11-29'), MON);
  assert.deepEqual(weekDays(MON), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
});

test('workingDays: same day, weekend, from on weekend, to < from, day off', () => {
  assert.equal(workingDays(MON, MON), 1);
  assert.equal(workingDays('2026-12-04', '2026-12-07'), 2, 'Fri → Mon skips Sat/Sun');
  assert.equal(workingDays('2026-11-28', MON), 1, 'from Sat');
  assert.equal(workingDays('2026-11-29', '2026-11-29'), 0, 'Sunday only');
  assert.equal(workingDays('2026-12-02', MON), 0);
  assert.equal(workingDays(MON, '2026-12-01', ['2026-12-01']), 1, 'day off on the due day');
});

test('localDate: local YYYY-MM-DD', () => {
  assert.equal(localDate(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});

test('timeBadge: null for Done and for no data; remaining alone shows (H1)', () => {
  assert.equal(badge({ column: 'done', oe: 8, due: TODAY }), null);
  assert.equal(badge({}), null);
  assert.deepEqual(badge({ remaining: 3 }), { text: 'còn 3h', label: 'còn 3h', level: 'plain', flags: [] });
});

test('timeBadge: text parts and visible label never start with a separator', () => {
  assert.equal(badge({ remaining: 3, oe: 8, due: '2026-12-03', logged: 2 }).label, 'còn 3h / OE 8h · hạn T5');
  const dueOnly = badge({ due: '2026-12-03' });
  assert.equal(dueOnly.text, 'hạn T5');
  assert.equal(dueOnly.label, 'hạn T5');
  const analyzed = badge({ analyzed: true });
  assert.equal(analyzed.text, '');
  assert.equal(analyzed.label, 'thiếu OE');
  assert.equal(badge({ oe: 8 }).text, 'OE 8h', 'no remaining, no due');
  assert.equal(badge({ remaining: 2.5 }).text, 'còn 2.5h');
  assert.equal(badge({ remaining: 1 / 3 }).text, 'còn 0.3h');
});

test('flag overdue / will-miss', () => {
  assert.deepEqual(ids(badge({ due: '2026-11-30' })), ['overdue']);
  assert.deepEqual(ids(badge({ due: TODAY })), [], 'due today is not overdue');
  assert.deepEqual(ids(badge({ due: '2026-12-02', remaining: 11.3 })), ['will-miss'], '2 days = 11.2h');
  assert.deepEqual(ids(badge({ due: '2026-12-02', remaining: 11.2 })), []);
  assert.deepEqual(ids(badge({ due: '2026-12-02', remaining: 6 }, { daysOff: ['2026-12-02'] })), ['will-miss', 'due-off-day']);
  assert.deepEqual(ids(badge({ due: '2026-11-30', remaining: 100 })), ['overdue'], 'overdue replaces will-miss');
  assert.deepEqual(ids(badge({ remaining: 100 })), [], 'no due → no will-miss');
  assert.deepEqual(ids(badge({ due: '2026-12-02' })), [], 'no remaining → no will-miss');
});

test('flag over-estimate', () => {
  const b = badge({ oe: 8, logged: 6, remaining: 3 });
  assert.deepEqual(b.flags, [{ id: 'over-estimate', level: 'warn', text: 'vượt OE +13%' }]);
  assert.equal(b.level, 'warn');
  assert.equal(badge({ oe: 8, logged: 9 }).flags[0].text, 'vượt OE +13%', 'remaining null counts as 0');
  assert.equal(badge({ oe: 8, logged: 8.02 }).flags[0].text, 'vượt OE +1%', 'tiny overrun shows at least +1%');
  assert.deepEqual(ids(badge({ oe: 8, logged: 4, remaining: 4 })), []);
  assert.deepEqual(ids(badge({ oe: null, logged: 4, remaining: 4 })), []);
  assert.deepEqual(ids(badge({ oe: 0, logged: 4, remaining: 4 })), []);
});

test('flag remaining-zero: 0, not null', () => {
  assert.deepEqual(ids(badge({ remaining: 0, oe: 8 })), ['remaining-zero']);
  assert.deepEqual(ids(badge({ remaining: null, oe: 8 })), []);
});

test('flag should-start: start <= today and still todo', () => {
  assert.deepEqual(ids(badge({ column: 'todo', start: TODAY, oe: 8 })), ['should-start']);
  assert.deepEqual(ids(badge({ column: 'todo', start: '2026-12-02', oe: 8 })), []);
  assert.deepEqual(ids(badge({ column: 'doing', start: MON, oe: 8 })), []);
});

test('flag missing-oe: analyzed and oe null / 0, hint from analyzer size', () => {
  assert.deepEqual(badge({ analyzed: true, analyzerSize: 'M' }).flags, [{ id: 'missing-oe', level: 'info', text: 'thiếu OE (gợi ý ~8h)' }]);
  assert.equal(badge({ analyzed: true, oe: 0, remaining: 2 }).flags[0].text, 'thiếu OE');
  assert.equal(badge({ analyzed: true, analyzerSize: 'XL' }).flags[0].text, 'thiếu OE', 'unknown size → no hours');
  assert.deepEqual(ids(badge({ analyzed: false, remaining: 2 })), []);
  assert.deepEqual(ids(badge({ analyzed: true, oe: 8 })), []);
});

test('flag due-off-day: Sat and a day off', () => {
  assert.deepEqual(ids(badge({ due: '2026-12-05' })), ['due-off-day']);
  assert.deepEqual(ids(badge({ due: '2026-12-03' }, { daysOff: ['2026-12-03'] })), ['due-off-day']);
  assert.deepEqual(ids(badge({ due: '2026-12-03' })), []);
});

test('timeBadge: priority order and level = worst', () => {
  const b = badge({ due: '2026-11-30', oe: 8, logged: 10 });
  assert.deepEqual(ids(b), ['overdue', 'over-estimate']);
  assert.equal(b.level, 'danger');
  assert.equal(b.label, 'OE 8h · hạn T2 · quá hạn');
});

test('capacity: totals, Done counted in committed/logged but not remaining', () => {
  const cards = [
    { column: 'doing', oe: 8, logged: 2, remaining: 6 },
    { column: 'done', oe: 4, logged: 4, remaining: 3 },
    { column: 'todo', oe: null, logged: null, remaining: null },
  ];
  const c = capacity(cards, { today: MON, daysOff: [] });
  assert.deepEqual(c, { week: MON, daysOff: [], hours: 28, committed: 12, logged: 6, remaining: 6, left: 28, warnings: [] });
});

test('capacity: both warnings, days off, today mid-week', () => {
  const c = capacity([{ column: 'doing', oe: 30, remaining: 20 }], { today: '2026-12-02', daysOff: ['2026-12-04'] });
  assert.equal(c.hours, 22.4);
  assert.equal(c.left, 11.2, 'Wed + Thu (Fri off)');
  assert.deepEqual(c.warnings, ['OE đã nhận vượt capacity', 'Còn lại vượt capacity còn lại tuần này']);
  assert.equal(capacity([], { today: '2026-12-02', daysOff: [] }).left, 16.8, 'Wed–Fri');
});

test('capacity: Sunday → next week, full week left, warning only above 28h', () => {
  const at = (remaining) => capacity([{ column: 'doing', remaining }], { today: '2026-11-29', daysOff: [] });
  assert.equal(at(28).week, MON);
  assert.equal(at(28).left, 28);
  assert.deepEqual(at(28).warnings, []);
  assert.deepEqual(at(28.1).warnings, ['Còn lại vượt capacity còn lại tuần này']);
});

test('daysOffFor: newest event for the week wins, other weeks ignored', () => {
  const events = [
    { event: 'days-off', week: MON, days: ['2026-12-01'] },
    { event: 'days-off', week: '2026-12-07', days: ['2026-12-08'] },
    { event: 'days-off', week: MON, days: ['2026-12-02', '2026-12-03'] },
    { event: 'move', task: 'X-1' },
  ];
  assert.deepEqual(daysOffFor(events, MON), ['2026-12-02', '2026-12-03']);
  assert.deepEqual(daysOffFor(events, '2026-12-14'), []);
  assert.deepEqual(daysOffFor([], MON), []);
});

test('validDaysOff: accepts [] and this week, rejects the rest', () => {
  assert.deepEqual(validDaysOff([], MON), []);
  assert.deepEqual(validDaysOff(['2026-12-02', '2026-12-01', '2026-12-02'], MON), ['2026-12-01', '2026-12-02']);
  assert.equal(validDaysOff(['2026-12-05'], MON), null, 'Saturday');
  assert.equal(validDaysOff(['2026-12-07'], MON), null, 'another week');
  assert.equal(validDaysOff('2026-12-01', MON), null, 'not an array');
  assert.equal(validDaysOff([20261201], MON), null, 'not a string');
  assert.equal(validDaysOff(['2026-12-1'], MON), null, 'bad format');
  assert.equal(validDaysOff(undefined, MON), null);
});
