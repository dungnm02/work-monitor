import assert from 'node:assert/strict';
import test from 'node:test';
import type { StepCard } from '../../shared/src/time.ts';
import {
  calibration, capacity, cardTotals, cardWorklogs, dayActivity, dayDrafts, daysOffFor, draftHours, estimateReport, failedOutboxIds, jiraStarted, localDate, logDates,
  mondayOnOrBefore, openFailures, shouldPrompt, stepEnded, timeBadge, type TimeBadge, type TimeCard, type TimeEvent, validDaysOff,
  weekDays, weekOf, workingDays,
} from '../src/board/time.ts';

// Week of Mon 2026-11-30 … Fri 2026-12-04. 2026-11-29 is a Sunday.
const MON = '2026-11-30';
const TODAY = '2026-12-01'; // Tue
const badge = (card: TimeCard, opts: { daysOff?: string[] } = {}): TimeBadge => timeBadge({ column: 'doing', oe: null, remaining: null, logged: null, due: null, start: null, analyzed: false, ...card }, { today: TODAY, daysOff: [], ...opts }) as TimeBadge;
const ids = (b: TimeBadge) => b.flags.map((f) => f.id);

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

test('timeBadge: null for a logged Done card and for no data; remaining alone shows (H1)', () => {
  assert.equal(badge({ column: 'done', oe: 8, due: TODAY, logged: 2 }), null);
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
  assert.equal(badge({ oe: 8, logged: 9 }).flags[0]?.text, 'vượt OE +13%', 'remaining null counts as 0');
  assert.equal(badge({ oe: 8, logged: 8.02 }).flags[0]?.text, 'vượt OE +1%', 'tiny overrun shows at least +1%');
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
  assert.equal(badge({ analyzed: true, oe: 0, remaining: 2 }).flags[0]?.text, 'thiếu OE');
  assert.equal(badge({ analyzed: true, analyzerSize: 'XL' }).flags[0]?.text, 'thiếu OE', 'unknown size → no hours');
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

test('timeBadge: card flags show on the chip, also without time data', () => {
  const noLink = { id: 'no-implement-link', level: 'warn' as const, text: 'Thiếu liên kết relates to tới task implement' };
  assert.deepEqual(timeBadge({ column: 'todo', flags: [noLink] }, { today: TODAY }), { text: '', label: noLink.text, level: 'warn', flags: [noLink] });
  assert.equal(timeBadge({ column: 'todo', oe: 8, flags: [noLink] }, { today: TODAY })!.label, `OE 8h · ${noLink.text}`, 'appended to the time text');
  const b = badge({ flags: [noLink] })!;
  assert.deepEqual(b.flags, [noLink]);
  assert.equal(b.level, 'warn');
  const late = timeBadge({ column: 'doing', due: '2000-01-03', remaining: 1, flags: [noLink] }, { today: TODAY })!;
  assert.deepEqual([late.level, late.flags[0]?.id], ['danger', 'overdue'], 'a warn card flag never hides an overdue danger');
});

test('capacity: OE total is a reference (committed), load is remaining of open cards; logged = this week on Jira', () => {
  const cards = [
    { column: 'doing', oe: 8, logged: 2, remaining: 6 },
    { column: 'done', oe: 4, logged: 4, remaining: 3 },
    { column: 'todo', oe: null, logged: null, remaining: null },
  ];
  const c = capacity(cards, { today: MON, daysOff: [] });
  assert.deepEqual(c, { week: MON, daysOff: [], hours: 28, committed: 12, logged: 0, remaining: 6, left: 28, warnings: [] });
});

test('capacity: on a Sunday "đã log tuần này" is the week just ending, weekend included', () => {
  // 2026-12-06 is a Sunday: the planning week is the next one, the worklogs' week started on 2026-11-30.
  const card = { column: 'doing', phases: [{ id: 'implement', oe: 4, myWorklogs: [
    { started: '2026-11-30T09:00:00', minutes: 60 },
    { started: '2026-12-05T10:00:00', minutes: 30 },
    { started: '2026-11-29T10:00:00', minutes: 600 },
  ] }] };
  const c = capacity([card], { today: '2026-12-06' });
  assert.equal(c.week, '2026-12-07');
  assert.equal(c.logged, 1.5, 'Mon + Sat of the ending week; the Sunday before it is out');
});

test('capacity: both warnings, days off, today mid-week', () => {
  const c = capacity([{ column: 'doing', oe: 30, remaining: 20 }], { today: '2026-12-02', daysOff: ['2026-12-04'] });
  assert.equal(c.hours, 22.4);
  assert.equal(c.left, 11.2, 'Wed + Thu (Fri off)');
  assert.deepEqual(c.warnings, ['Còn lại vượt capacity còn lại tuần này'], 'OE above capacity is no warning');
  assert.equal(capacity([], { today: '2026-12-02', daysOff: [] }).left, 16.8, 'Wed–Fri');
});

test('capacity: Sunday → next week, full week left, warning only above 28h', () => {
  const at = (remaining: number) => capacity([{ column: 'doing', remaining }], { today: '2026-11-29', daysOff: [] });
  assert.equal(at(28).week, MON);
  assert.equal(at(28).left, 28);
  assert.deepEqual(at(28).warnings, []);
  assert.deepEqual(at(28.1).warnings, ['Còn lại vượt capacity còn lại tuần này']);
});

// A Jira worklog `started` on a local day of the test week (December 2026).
const startedAt = (day: number, h = 9, min = 0) => new Date(2026, 11, day, h, min).toISOString();

test('capacity: "đã log tuần này" = my Jira worklogs of the week (card + sub-tasks) + queued board logs, once', () => {
  const queued: TimeEvent = { event: 'worklog', task: 'A-1', date: '2026-12-03', minutes: 30, marker: 'wm:aaaaaaaa' };
  const failed: TimeEvent = { event: 'worklog', task: 'A-1', date: '2026-12-03', minutes: 45, marker: 'wm:bbbbbbbb', outboxId: 'o1' };
  const lastWeek: TimeEvent = { event: 'worklog', task: 'A-1', date: '2026-11-27', minutes: 60 };
  const cards = [{
    column: 'doing', oe: 10, remaining: 4,
    myWorklogs: [{ started: startedAt(2), minutes: 60 }],
    phases: [{ oe: 6, remaining: 2, myWorklogs: [{ started: startedAt(1), minutes: 120 }] }],
  }];
  const c = capacity(cards, { today: '2026-12-03', daysOff: [], events: [queued, failed, lastWeek], failedIds: new Set(['o1']) });
  assert.equal(c.logged, 3.5, '3h on Jira + 0.5h queued; the failed line and last week stay out');

  const synced = [{
    column: 'doing', oe: 10, remaining: 4,
    myWorklogs: [{ started: startedAt(2), minutes: 60 }, { started: startedAt(3), minutes: 30, comment: 'did it [wm:aaaaaaaa]' }],
    phases: [{ oe: 6, remaining: 2, myWorklogs: [{ started: startedAt(1), minutes: 120 }] }],
  }];
  assert.equal(capacity(synced, { today: '2026-12-03', daysOff: [], events: [queued] }).logged, 3.5, 'the marker is in Jira: still once');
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

// ---- WM-20: log work ----

test('mondayOnOrBefore: Sat/Sun → the Monday before, Mon → itself, Wed → that Monday', () => {
  assert.equal(mondayOnOrBefore('2026-11-28'), '2026-11-23');
  assert.equal(mondayOnOrBefore('2026-11-29'), '2026-11-23');
  assert.equal(mondayOnOrBefore('2026-11-23'), '2026-11-23');
  assert.equal(mondayOnOrBefore('2026-11-25'), '2026-11-23');
});

test('logDates: Monday … today inclusive', () => {
  const d = logDates('2026-11-29');
  assert.equal(d.length, 7);
  assert.equal(d[0], '2026-11-23');
  assert.equal(d[6], '2026-11-29');
  assert.deepEqual(logDates('2026-11-30'), ['2026-11-30']);
});

// Local times, so the test passes in any timezone.
const at = (h: number, min: number, s = 0, day = 25) => new Date(2026, 10, day, h, min, s).toISOString();
const ev = (task: string, ts: string, event = 'Stop'): TimeEvent => ({ ts, task, event });
const DAY = '2026-11-25';

test('draftHours: gaps > 30 min cut, other task / date ignored, no events → 0 / null', () => {
  assert.deepEqual(draftHours([], 'A-1', DAY), { hours: 0, started: null });
  const evs: Array<TimeEvent | null> = [at(9, 0), at(9, 20), at(9, 40), at(11, 0), at(11, 10)].map((ts) => ev('A-1', ts));
  evs.push(ev('B-1', at(9, 10)), ev('A-1', at(9, 50, 0, 24)), { task: 'A-1', event: 'Stop', ts: 'garbage' }, null);
  assert.deepEqual(draftHours(evs.reverse(), 'A-1', DAY), { hours: 0.75, started: at(9, 0) });
});

test('draftHours: a gap of exactly 30 min counts, 30 min + 1 s is cut', () => {
  assert.equal(draftHours([ev('A-1', at(9, 0)), ev('A-1', at(9, 30))], 'A-1', DAY).hours, 0.5);
  assert.equal(draftHours([ev('A-1', at(9, 0)), ev('A-1', at(9, 30, 1))], 'A-1', DAY).hours, 0);
});

test('draftHours: board worklogs are subtracted, not counted, floor at 0; started after the last worklog', () => {
  const base = [ev('A-1', at(9, 0)), ev('A-1', at(9, 30)), ev('A-1', at(10, 0))]; // 1h
  const log = (ts: string, minutes: number, date = DAY): TimeEvent => ({ ts, task: 'A-1', event: 'worklog', date, minutes });
  assert.deepEqual(draftHours([...base, log(at(10, 5), 30)], 'A-1', DAY), { hours: 0.5, started: at(10, 5) }, 'no event after the worklog → its ts');
  assert.equal(draftHours([...base, log(at(10, 5), 120)], 'A-1', DAY).hours, 0);
  assert.equal(draftHours([...base, log(at(10, 5), 30, '2026-11-24')], 'A-1', DAY).hours, 1, 'a worklog for another date is ignored');
  const more = [...base, log(at(9, 40), 30), ev('A-1', at(10, 20))];
  assert.equal(draftHours(more, 'A-1', DAY).started, at(10, 0), 'first counted event after the last worklog');
  const late = [...base, log(at(10, 0, 0, 27), 30)];
  assert.equal(draftHours(late, 'A-1', DAY).started, at(9, 0), 'a past-date log made later keeps started on its date');
  assert.equal(draftHours([log(at(10, 0, 0, 27), 30)], 'A-1', DAY).started, null, 'no events that day → null (server uses 09:00)');
});

test('draftHours: a failed outbox worklog is not subtracted; a retried one is, a dismissed one stays restored', () => {
  const base = [ev('A-1', at(9, 0)), ev('A-1', at(9, 30)), ev('A-1', at(10, 0))]; // 1h
  const log: TimeEvent = { ts: at(10, 5), task: 'A-1', event: 'worklog', date: DAY, minutes: 30, outboxId: 'o1' };
  assert.equal(draftHours([...base, log], 'A-1', DAY).hours, 0.5, 'a normal board worklog is subtracted');
  assert.equal(draftHours([...base, log], 'A-1', DAY, new Set(['o1'])).hours, 1, 'its sync failed → the hours come back');

  const dismissed: Array<TimeEvent | null> = [...base, log, { event: 'outbox-dismiss', id: 'o1' }];
  assert.deepEqual([...failedOutboxIds([{ id: 'o1' }], dismissed)], ['o1'], 'dismiss keeps the hours restored');
  assert.equal(draftHours(dismissed, 'A-1', DAY, failedOutboxIds([{ id: 'o1' }], dismissed)).hours, 1);

  const retried: Array<TimeEvent | null> = [...base, log, { event: 'outbox-retry', id: 'o1', newId: 'o2' }];
  assert.deepEqual([...failedOutboxIds([{ id: 'o1' }], retried)], [], 'the retry is queued → subtract again');
  assert.equal(draftHours(retried, 'A-1', DAY, failedOutboxIds([{ id: 'o1' }], retried)).hours, 0.5);

  const again: Array<TimeEvent | null> = [...base, log, { event: 'outbox-retry', id: 'o1', newId: 'o2' }];
  const restored = failedOutboxIds([{ id: 'o2' }], again);
  assert.deepEqual([...restored].sort(), ['o1', 'o2'], 'the retry failed too → the original hours come back');
  assert.equal(draftHours(again, 'A-1', DAY, restored).hours, 1);
  assert.equal(draftHours([...base, { ...log, outboxId: undefined }], 'A-1', DAY, new Set(['o1'])).hours, 0.5, 'rest/script events have no id → unaffected');
});

test('draftHours: my Jira worklogs on the card and its sub-tasks cut the draft, never below 0', () => {
  const base = [0, 30, 60, 90, 120, 150, 180].map((m) => ev('A-1', at(9 + Math.floor(m / 60), m % 60))); // 3h
  assert.equal(draftHours(base, 'A-1', DAY).hours, 3, 'no Jira worklog: the full 3h');
  const card = { key: 'A-1', title: 'Alpha', phases: [{ myWorklogs: [{ started: at(9, 15), minutes: 120 }] }] } satisfies TimeCard;
  assert.equal(draftHours(base, 'A-1', DAY, new Set(), cardWorklogs(card)).hours, 1, '2h logged by hand on a sub-task');
  assert.equal(draftHours(base, 'A-1', DAY, new Set(), [{ started: at(11, 0, 0, 24), minutes: 120 }]).hours, 3, 'a worklog of another day is ignored');
  assert.equal(draftHours(base, 'A-1', DAY, new Set(), [{ started: at(9, 15), minutes: 300 }]).hours, 0, 'never below 0');
  assert.deepEqual(dayDrafts(base, DAY, [card]), { items: [{ key: 'A-1', title: 'Alpha', hours: 1, started: at(9, 0), jiraHours: 2 }] }, 'the day row shows what Jira has');
});

test('draftHours: a board worklog counts once — queued now, in Jira after the sync', () => {
  const base = [0, 30, 60, 90, 120].map((m) => ev('A-1', at(9 + Math.floor(m / 60), m % 60))); // 2h
  const log: TimeEvent = { ts: at(11, 5), task: 'A-1', event: 'worklog', date: DAY, minutes: 60, marker: 'wm:aaaaaaaa' };
  assert.equal(draftHours([...base, log], 'A-1', DAY).hours, 1, 'queued: the board event subtracts its hour');
  const inJira = [{ started: at(11, 0), minutes: 60, comment: 'did it [wm:aaaaaaaa]' }];
  assert.equal(draftHours([...base, log], 'A-1', DAY, new Set(), inJira).hours, 1, 'synced: Jira has it, the event is skipped');
});

test('openFailures: dismissed and retried lines are no longer shown', () => {
  const failures = [{ id: 'o1' }, { id: 'o2' }, { id: 'o3' }];
  assert.deepEqual(openFailures(failures, [null, { event: 'stop' }, { event: 'outbox-dismiss', id: 'o1' }, { event: 'outbox-retry', id: 'o2', newId: 'o4' }]), [{ id: 'o3' }]);
});

test('timeBadge: a card failure is a danger flag before the time flags, also on a Done card with hours', () => {
  const failed = { id: 'jira-failed:o1', level: 'danger' as const, text: 'Log 1.5h vào A-1 thất bại: mất mạng' };
  const b = badge({ remaining: 3, flags: [failed] });
  assert.equal(b.level, 'danger');
  assert.deepEqual(ids(b), ['jira-failed:o1']);
  assert.equal(b.label, 'còn 3h · Log 1.5h vào A-1 thất bại: mất mạng');
  const done = badge({ column: 'done', logged: 2, flags: [failed] });
  assert.deepEqual(ids(done), ['jira-failed:o1'], 'a logged Done card normally has no chip, a failure still shows');
  const warnDone = badge({ column: 'done', logged: 0, flags: [failed] });
  assert.deepEqual(ids(warnDone), ['jira-failed:o1', 'done-no-log'], 'the failure comes first');
  assert.equal(warnDone.level, 'danger');
});

test('dayDrafts: only the given cards with hours, earliest start first', () => {
  const evs = [ev('A-1', at(10, 0)), ev('A-1', at(10, 30)), ev('B-1', at(9, 0)), ev('B-1', at(9, 15)), ev('C-1', at(11, 0)), ev('X-9', at(8, 0)), ev('X-9', at(8, 30))];
  const cards = [{ key: 'A-1', title: 'Alpha' }, { key: 'B-1', title: 'Beta' }, { key: 'C-1', title: 'Gamma' }];
  assert.deepEqual(dayDrafts(evs, DAY, cards), {
    items: [
      { key: 'B-1', title: 'Beta', hours: 0.25, started: at(9, 0), jiraHours: 0 },
      { key: 'A-1', title: 'Alpha', hours: 1, started: at(10, 0), jiraHours: 0 },
    ],
  }, 'C-1 has no gap → 0 hours, X-9 is not on the board; B 9:15 → A 10:00 is 45 min, so it is cut');
  assert.deepEqual(dayDrafts(evs, '2026-11-24', cards), { items: [] });
});

// ---- J5: one shared timeline per day ----

test('dayActivity: plan example A 9:00, B 9:10, A 9:25 → A 10 min, B 15 min, 25 in total', () => {
  const activity = dayActivity([ev('A-1', at(9, 0)), ev('B-1', at(9, 10)), ev('A-1', at(9, 25))], DAY);
  assert.deepEqual([...activity], [['A-1', 10], ['B-1', 15]]);
  assert.equal([...activity.values()].reduce((a, m) => a + m, 0), 25, 'not 35');
});

test('dayActivity: two agents in parallel count each gap once, to the task of the earlier event', () => {
  const activity = dayActivity([ev('A-1', at(9, 0)), ev('B-1', at(9, 5)), ev('A-1', at(9, 10)), ev('B-1', at(9, 15))], DAY);
  assert.deepEqual([...activity], [['A-1', 10], ['B-1', 5]]);
  assert.equal([...activity.values()].reduce((a, m) => a + m, 0), 15, 'not 30');
});

test('dayActivity: a gap over 30 min is cut, exactly 30 min counts; a lone task keeps the old rule', () => {
  const split = dayActivity([ev('A-1', at(9, 0)), ev('B-1', at(9, 31)), ev('A-1', at(9, 45))], DAY);
  assert.deepEqual([...split], [['A-1', 0], ['B-1', 14]], 'the 31-min gap is cut, the next one belongs to B');
  assert.deepEqual([...dayActivity([ev('A-1', at(9, 0)), ev('B-1', at(9, 30))], DAY)], [['A-1', 30], ['B-1', 0]]);
  const single = [0, 30, 60, 90].map((m) => ev('A-1', at(9 + Math.floor(m / 60), m % 60)));
  assert.deepEqual([...dayActivity(single, DAY)], [['A-1', 90]], 'the same 30-min gaps as the per-task draft');
  assert.equal(draftHours(single, 'A-1', DAY).hours, 1.5);
});

test('dayActivity: board bookkeeping events are not on the timeline', () => {
  const base = [ev('A-1', at(9, 0)), ev('A-1', at(9, 31))]; // 31 min apart: no gap under the rule
  const noise: Array<TimeEvent | null> = [
    { ts: at(9, 10), task: 'A-1', event: 'move' },
    { ts: at(9, 15), task: 'A-1', event: 'transition' },
    { ts: at(9, 20), task: 'A-1', event: 'outbox-retry', id: 'o1', newId: 'o2' },
    { ts: at(9, 25), task: 'A-1', event: 'outbox-dismiss', id: 'o1' },
    { ts: at(10, 0), event: 'days-off', week: MON, days: [] },
    { ts: at(9, 5), task: 'A-1', event: 'worklog', date: DAY, minutes: 30 },
  ];
  assert.deepEqual([...dayActivity([...base, ...noise], DAY)], [['A-1', 0]], 'a counted bookkeeping line would add 31 min');
  assert.equal(draftHours([...base, ...noise], 'A-1', DAY).hours, 0);
});

test('draftHours: each task gets its own share of the shared timeline, then the Jira subtraction', () => {
  const evs = [ev('A-1', at(9, 0)), ev('B-1', at(9, 10)), ev('A-1', at(9, 25))];
  assert.equal(draftHours(evs, 'A-1', DAY).hours, 0.25, '10 min rounds to 0.25 h');
  assert.equal(draftHours(evs, 'B-1', DAY).hours, 0.25, '15 min rounds to 0.25 h');
  assert.equal(draftHours(evs, 'C-1', DAY).hours, 0);
  assert.equal(draftHours([...evs, { ts: at(9, 30), task: 'B-1', event: 'worklog', date: DAY, minutes: 30 }], 'B-1', DAY).hours, 0, 'B 15 min − 30 min log → 0');
});

test('dayDrafts: rounding alone never trips the double-count guard', () => {
  const evs = [ev('A-1', at(9, 0)), ev('B-1', at(9, 10)), ev('A-1', at(9, 25))];
  const cards = [{ key: 'A-1', title: 'Alpha' }, { key: 'B-1', title: 'Beta' }];
  assert.deepEqual(dayDrafts([ev('A-1', at(9, 0)), ev('A-1', at(9, 30))], DAY, cards.slice(0, 1)), {
    items: [{ key: 'A-1', title: 'Alpha', hours: 0.5, started: at(9, 0), jiraHours: 0 }],
  }, 'no warning when the drafts fit');
  assert.equal(dayDrafts(evs, DAY, cards).warning, undefined, '25 min of activity shown as 2 × 0.25 h is rounding, not double counting');
});

test('jiraStarted: local time + ±hhmm offset, round-trips', () => {
  const d = new Date(2026, 10, 25, 9, 5, 7);
  const out = jiraStarted(d);
  assert.match(out, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000[+-]\d{4}$/);
  assert.ok(out.startsWith('2026-11-25T09:05:07.000'));
  assert.equal(new Date(out.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).getTime(), d.getTime());
  // Sign flipped, zero padded, half-hour zones.
  const fake = (off: number) => Object.assign(new Date(2026, 0, 2, 3, 4, 5), { getTimezoneOffset: () => off });
  assert.ok(jiraStarted(fake(-420)).endsWith('+0700'));
  assert.ok(jiraStarted(fake(-330)).endsWith('+0530'));
  assert.ok(jiraStarted(fake(300)).endsWith('-0500'));
  assert.ok(jiraStarted(fake(0)).endsWith('+0000'));
});

test('stepEnded: only real step ends prompt', () => {
  const c = (column: string, more: Partial<StepCard> & { blocked?: boolean } = {}) => ({ key: 'A-1', since: 'T1', column, urgent: false, reason: null, ...more });
  assert.equal(stepEnded('ai', c('you')), 'A-1|T1');
  assert.equal(stepEnded('ai', c('doing', { waiting: { reason: 'Chờ review', since: 'T1' } })), 'A-1|T1');
  assert.equal(stepEnded('ai', c('doing', { waiting: { reason: 'Chờ review', since: 'T1' }, reason: 'Hết quota harness' })), null, 'a waiting card still respects the quota exclusion');
  assert.equal(stepEnded('ai', c('you', { urgent: true })), null, 'permission wait');
  assert.equal(stepEnded('ai', c('you', { reason: 'Hết quota harness — reset 3pm' })), null, 'usage limit');
  assert.equal(stepEnded('ai', c('you', { reason: 'Đã huỷ Phân tích' })), 'A-1|T1', 'a cancel prompts');
  assert.equal(stepEnded('ai', c('you', { reason: 'Agent lỗi (exit 1) — xem Tiến độ', blocked: true })), 'A-1|T1', 'an agent error prompts');
  assert.equal(stepEnded('you', c('ai')), null);
  assert.equal(stepEnded('todo', c('doing')), null);
  assert.equal(stepEnded('doing', c('done')), 'A-1|T1');
  assert.equal(stepEnded('done', c('done')), null);
  assert.equal(stepEnded(undefined, c('you')), null);
});

test('shouldPrompt: ≥ 0.25h, and ≥ 0.25h more than the dismissed draft', () => {
  assert.equal(shouldPrompt(0.2), false);
  assert.equal(shouldPrompt(0.25), true);
  assert.equal(shouldPrompt(1.1, 1.0), false);
  assert.equal(shouldPrompt(1.25, 1.0), true);
});

test('stepEnded / shouldPrompt run from their source alone (they are injected into the page)', () => {
  const [se, sp] = new Function(`${stepEnded}\n${shouldPrompt}\nreturn [stepEnded, shouldPrompt]`)() as [typeof stepEnded, typeof shouldPrompt];
  assert.equal(se('ai', { key: 'A-1', since: 'T', column: 'you', reason: 'Hết quota harness — x' }), null);
  assert.equal(se('ai', { key: 'A-1', since: 'T', column: 'you' }), 'A-1|T');
  assert.equal(sp(0.5, null), true);
});

test('timeBadge: Done with no time logged warns (AC-6)', () => {
  for (const logged of [0, null]) {
    const b = badge({ column: 'done', logged });
    assert.deepEqual(ids(b), ['done-no-log']);
    assert.equal(b.level, 'warn');
    assert.equal(b.label, 'Done chưa log giờ');
  }
  assert.equal(badge({ column: 'done', logged: 2 }), null);
  assert.equal(badge({ column: 'done', logged: 0, loggedTotal: 2 }), null, 'time on subtasks counts');
});

test('calibration: actual / OE per analyzer size over Done cards only (WM-21)', () => {
  const cards = [
    { column: 'done', oe: 8, logged: 10, analyzerSize: 'M' },
    { column: 'done', oe: 8, loggedTotal: 14, logged: 1, analyzerSize: 'M' }, // subtasks count
    { column: 'done', oe: 4, logged: 2, analyzerSize: 'S' },
    { column: 'doing', oe: 8, logged: 20, analyzerSize: 'M' }, // not done
    { column: 'done', oe: null, logged: 3, analyzerSize: 'L' }, // no OE
    { column: 'done', oe: 8, logged: 0, analyzerSize: 'L' }, // no log
    { column: 'done', oe: 8, logged: 5, analyzerSize: null },
  ];
  assert.deepEqual(calibration(cards), { M: { n: 2, oe: 16, actual: 24, ratio: 1.5 }, S: { n: 1, oe: 4, actual: 2, ratio: 0.5 } });
  const b = timeBadge({ column: 'todo', oe: null, remaining: null, due: null, analyzed: true, analyzerSize: 'M' }, { today: '2026-11-25', calib: calibration(cards) }) as TimeBadge;
  assert.equal(b.flags[0]?.text, 'thiếu OE (gợi ý ~8h; size M thực tế 1.5× OE, 2 task)');
  const plain = timeBadge({ column: 'todo', oe: null, remaining: null, due: null, analyzed: true, analyzerSize: 'L' }, { today: '2026-11-25', calib: calibration(cards) }) as TimeBadge;
  assert.equal(plain.flags[0]?.text, 'thiếu OE (gợi ý ~16h)');
});

test('estimateReport: Done uses logged, open adds remaining, raise reasons per task, calibration footer (WM-21)', () => {
  const cards = [
    { key: 'A-1', title: 'Login', column: 'done', oe: 8, logged: 10, remaining: 2, analyzerSize: 'M' },
    { key: 'A-2', title: 'Profile', column: 'doing', oe: 4, logged: 1, remaining: 2 },
    { key: 'A-3', title: 'No time', column: 'todo', oe: null, logged: null, remaining: null },
    { key: 'A-4', title: 'No OE', column: 'doing', oe: null, logged: 1.5, remaining: null },
  ];
  const events = [
    { event: 'worklog', task: 'A-1', date: '2026-11-24', minutes: 60, remainingMinutes: 180, reason: 'API thay đổi' },
    { event: 'worklog', task: 'A-1', date: '2026-11-25', minutes: 60 },
    null,
  ];
  assert.equal(estimateReport(cards, events, { sprint: 'S1', today: '2026-11-25' }), [
    'Báo cáo estimate — S1 (2026-11-25)',
    '',
    '- A-1 Login [Done]: OE 8h · đã log 10h · +25% so với OE',
    '  · 2026-11-24: tăng remaining lên 3h — API thay đổi',
    '- A-2 Profile: OE 4h · đã log 1h · còn 2h · -25% so với OE',
    '- A-4 No OE: chưa có OE · đã log 1.5h',
    '',
    'Thực tế / OE theo size: M 1.3× (1 task)',
  ].join('\n'));
  assert.match(estimateReport([], [], { today: '2026-11-25' }), /^Báo cáo estimate \(2026-11-25\)\n\n\(chưa có task nào/);
});

// ---- J6: a card's hours come from its phase sub-tasks ----

test('cardTotals: phase sub-tasks sum; the parent is only a container; no phases → the card itself', () => {
  const phases = [
    { id: 'analyze', label: 'Analyze', oe: 2, remaining: 0, logged: 2 },
    { id: 'implement', label: 'Implement', oe: 4, remaining: 2, logged: 2 },
    { id: 'selftest', label: 'Self test', oe: 1, remaining: 1, logged: 0 },
  ];
  assert.deepEqual(cardTotals({ oe: 99, remaining: 98, logged: 97, phases }), { oe: 7, remaining: 3, logged: 4 }, 'the parent OE / remaining / own logged are ignored');
  assert.deepEqual(cardTotals({ oe: 99, remaining: 98, logged: 1, loggedTotal: 5, phases }), { oe: 7, remaining: 3, logged: 5 }, "logged = Jira's aggregate, so a log on the parent still counts");
  assert.deepEqual(cardTotals({ oe: 8, remaining: 3, logged: 1 }), { oe: 8, remaining: 3, logged: 1 }, 'no phases → the card itself');
  assert.deepEqual(cardTotals({ oe: 8, remaining: 3, logged: 1, loggedTotal: 5 }), { oe: 8, remaining: 3, logged: 5 }, 'no phases → loggedTotal first');
  assert.deepEqual(cardTotals({ phases: [{ oe: 2 }, { oe: null, remaining: 1 }, null] }), { oe: 2, remaining: 1, logged: null }, 'a null phase counts as 0 only once another has a value');
  assert.deepEqual(cardTotals({ phases: [{ oe: null, remaining: null, logged: null }] }), { oe: null, remaining: null, logged: null }, 'all null → null');
});

test('timeBadge: phases supply OE, logged and remaining; no "thiếu OE" when the sub-tasks have OE', () => {
  const card: TimeCard = {
    column: 'doing', analyzed: true,
    oe: 99, remaining: 99, logged: 99, // parent's own numbers are ignored
    phases: [
      { label: 'Analyze', oe: 2, remaining: 0, logged: 2 },
      { label: 'Implement', oe: 4, remaining: 2, logged: 2 },
      { label: 'Self test', oe: 1, remaining: 1, logged: 0 },
    ],
  };
  const b = badge(card);
  assert.equal(b.text, 'còn 3h / OE 7h', 'the chip shows the sums');
  assert.deepEqual(ids(b), [], 'no missing OE when every phase has one');
  assert.equal(badge({ ...card, phases: [{ label: 'Analyze', oe: 2, remaining: 0, logged: 2 }] }).level, 'warn', 'remaining 0 still flags');
});

test('timeBadge + estimateReport: a log on a sub-task moves both by the same number', () => {
  const card: TimeCard = {
    key: 'A-1', title: 'T', column: 'doing',
    phases: [
      { label: 'Analyze', oe: 2, remaining: 0, logged: 2 },
      { label: 'Implement', oe: 4, remaining: 0, logged: 4 },
    ],
  };
  const b = badge(card);
  assert.equal(b.text, 'còn 0h / OE 6h');
  assert.equal(cardTotals(card).logged, 6);
  assert.match(estimateReport([card], [], { today: '2026-12-01' }), /- A-1 T: OE 6h · đã log 6h · còn 0h · 0% so với OE/);
});

test('flag missing-oe: a partial OE names the phase; all missing keeps the hint', () => {
  const partial = badge({
    column: 'doing', analyzed: true,
    phases: [{ label: 'Analyze', oe: 2, remaining: 0, logged: 2 }, { label: 'Self test' }],
  });
  assert.equal(partial.flags.find((f) => f.id === 'missing-oe')?.text, 'thiếu OE: Self test');
  const all = badge({ column: 'doing', analyzed: true, analyzerSize: 'M', phases: [{ label: 'Analyze' }, { label: 'Implement', oe: 0 }] });
  assert.equal(all.flags.find((f) => f.id === 'missing-oe')?.text, 'thiếu OE (gợi ý ~8h)');
});

test('capacity: sums the phase sub-tasks for OE and remaining', () => {
  const c = capacity([
    {
      column: 'doing', oe: 99, remaining: 99, logged: 99,
      phases: [{ label: 'Analyze', oe: 2, remaining: 2, logged: 0 }, { label: 'Implement', oe: 4, remaining: 1, logged: 3 }],
    },
    { column: 'done', oe: 1, logged: 1 },
  ], { today: MON, daysOff: [] });
  assert.deepEqual([c.committed, c.remaining], [7, 3]);
});

test('timeBadge: "Done chưa log" reads the phases too', () => {
  assert.equal(badge({ column: 'done', phases: [{ label: 'Implement', oe: 4, logged: 2 }] }), null);
  assert.deepEqual(ids(badge({ column: 'done', logged: 2, phases: [{ label: 'Implement', oe: 4 }] }) as TimeBadge), ['done-no-log'], 'the parent log alone does not count');
});

test('malformed sprint dates: TBD due returns without hanging, numeric due does not throw', () => {
  const card = { column: 'todo', oe: 8, remaining: 8, logged: null, analyzed: false };
  assert.equal(workingDays('2026-11-30', 'TBD'), 0);
  assert.equal(workingDays('TBD', '2026-12-03'), 0);
  const tbd = timeBadge({ ...card, due: 'TBD' }, { today: '2026-11-30' }) as TimeBadge;
  assert.ok(tbd, 'returns a badge');
  assert.equal(tbd.flags.some((f) => f.id === 'will-miss' || f.id === 'overdue'), false, 'a bad due date is treated as no due date');
  assert.doesNotThrow(() => timeBadge({ ...card, due: 20261203 }, { today: '2026-11-30' }));
  assert.doesNotThrow(() => timeBadge({ ...card, start: 20261130 }, { today: '2026-11-30' }));
});
