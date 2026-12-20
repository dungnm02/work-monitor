import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { classify, buildBoard, canMove, taskKeyFromBranch, baLinks, confluenceUrls, parsePhases, STEP_LABELS, STEP_PHASE, ACTION_PHASE, columnFromEvent, stallInfo, staleOf, typicalDuration, implementKeyOf } from '../src/board/board.ts';
import { gitCli } from '../src/services/vcs/git-cli.ts';
import { suggestAction } from '../src/runner/index.ts';
import type { Board, BoardEvent, Card, IssueLink, RawIssue, Sprint, StatusCategory } from '../src/board/board.ts';

const VCS = gitCli();
const { ensure: ensureRepo, commitAll } = VCS.history;
const newestCommit = VCS.history.headOf;

const mock = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../mock/sprint.json', import.meta.url)), 'utf8')) as { sprint: Sprint; issues: RawIssue[]; related?: RawIssue[] };
const board = (events: BoardEvent[] = [], issues: RawIssue[] = mock.issues) => buildBoard({ sprint: mock.sprint, issues, events });
const col = (b: Board, key: string) => b.cards.find((c) => c.key === key)!?.column;

test('classify: only parent tasks and in-progress review sub-tasks become cards', () => {
  const byKey = Object.fromEntries(mock.issues.map((i) => [i.key, classify(i)]));
  assert.equal(byKey['ABC-101'], 'task');
  assert.equal(byKey['ABC-106'], null, 'Analyze sub-task hidden');
  assert.equal(byKey['ABC-110'], null, 'Task Review parent is a container');
  assert.equal(byKey['ABC-119'], null, 'Task Review parent is a container');
  assert.equal(byKey['ABC-120'], null, 'Task Review parent is a container');
  assert.equal(byKey['ABC-111'], 'review', 'review sub-task in progress');
  assert.equal(byKey['ABC-112'], 'review', 'review sub-task still To Do is a card too');
  assert.equal(byKey['ABC-118'], 'review', 'review sub-task still To Do is a card too');
});

test('classify: the whole word "review"; "Preview" is not a review, "fix" is excluded', () => {
  const subIssue = (summary: string): RawIssue => ({ key: 'X-9', summary, subtask: true, statusCategory: 'new' });
  assert.equal(classify(subIssue('Preview page')), null);
  assert.equal(classify(subIssue('Code review')), 'review');
  assert.equal(classify(subIssue('Review code')), 'review');
  assert.equal(classify(subIssue('Fix review comments')), null);
});

test('classify: parent review container vs review mid-title (WM-10)', () => {
  const parent = (summary: string): RawIssue => ({ key: 'X-1', summary, subtask: false, statusCategory: 'new' });
  assert.equal(classify(parent('Board: parent tasks whose title mentions "review" disappear')), 'task', 'AC-1');
  assert.equal(classify(parent('review ABC-090 upload avatar')), null, 'AC-2, case-insensitive');
  assert.equal(classify(parent('Review fix for login')), 'task', 'exclude still applies to parents');
  assert.equal(classify({ key: 'X-2', summary: 'Code review', subtask: true, statusCategory: 'indeterminate' }), 'review', 'AC-3');
  const opts = { reviewRegex: /review/i, parentReviewRegex: /^CR:/i, excludeRegex: /fix/i };
  assert.equal(classify(parent('CR: login'), opts), null, 'custom parent rule');
  const legacy = { reviewRegex: /review/i, excludeRegex: /fix/i };
  assert.equal(classify(parent('Review ABC-090'), legacy), null, 'opts without parentReviewRegex fall back to /^review/i');
  assert.equal(classify(parent('Update the review page'), legacy), 'task', 'fallback is start-anchored');
});

test('columns from Jira status when there are no local events', () => {
  const b = board();
  assert.equal(col(b, 'ABC-101'), 'doing');
  assert.equal(col(b, 'ABC-102'), 'todo');
  assert.equal(col(b, 'ABC-104'), 'done');
  assert.equal(col(b, 'ABC-111'), 'doing');
  assert.deepEqual([b.wip.slots, b.wip.reviews], [2, 1]);
});

test('hook events move cards; latest event wins; Jira Done always wins', () => {
  const b = board([
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'UserPromptSubmit' },
    { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'Stop' },
    { ts: '2026-11-29T10:01:00Z', task: 'ABC-111', event: 'UserPromptSubmit' },
    { ts: '2026-11-29T10:09:00Z', task: 'ABC-104', event: 'UserPromptSubmit' },
  ]);
  assert.equal(col(b, 'ABC-101'), 'you');
  assert.equal(col(b, 'ABC-111'), 'ai');
  assert.equal(col(b, 'ABC-104'), 'done');
});

test('permission notification is urgent; skill status sets step and blocked', () => {
  const b = board([
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'Notification', message: 'Claude needs your permission to use Bash' },
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-102', event: 'Stop', status: { status: 'needs-human', step: 'P7', next: 'Review PLAN.md', skill: 'plan-writer', mode: 'write' } },
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-103', event: 'Stop', status: { status: 'blocked', note: 'BE API not ready' } },
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-105', event: 'Stop', status: { status: 'waiting-others', next: 'Wait for PR review' } },
  ]);
  const c = Object.fromEntries(b.cards.map((x) => [x.key, x]));
  assert.equal(c['ABC-101']!.urgent, true);
  assert.equal(c['ABC-102']!.step, 'P7');
  assert.equal(c['ABC-102']!.mode, 'write');
  assert.equal(c['ABC-103']!.blocked, true);
  assert.equal(c['ABC-105']!.column, 'doing');
  assert.deepEqual(c['ABC-105']!.waiting, { reason: 'Wait for PR review', since: '2026-11-29T10:00:00Z' });
});

test('idle notification after Stop keeps the skill step; permission notification still wins', () => {
  const stop = { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'Stop', status: { status: 'needs-human', step: 'P10', next: 'Run checklist' } };
  const idle = { ts: '2026-11-29T10:01:00Z', task: 'ABC-101', event: 'Notification', message: 'Claude is waiting for your input' };
  const perm = { ts: '2026-11-29T10:02:00Z', task: 'ABC-101', event: 'Notification', message: 'Claude needs your permission to use Bash' };
  let c = board([stop, idle]).cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.step, 'P10');
  c = board([stop, idle, perm]).cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.urgent, true);
});

test('neutral events: prompt, waiting with permission, then stop read like the Claude names', () => {
  const prompt = { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'prompt' };
  const perm = { ts: '2026-11-29T10:01:00Z', task: 'ABC-101', event: 'waiting', message: 'needs', permission: true };
  let c = board([prompt, perm]).cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.column, 'you');
  assert.equal(c.urgent, true);
  const stop = { ts: '2026-11-29T10:02:00Z', task: 'ABC-101', event: 'stop', status: { status: 'needs-human', step: 'P10', next: 'Run checklist' } };
  c = board([prompt, perm, stop]).cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.column, 'you');
  assert.equal(c.step, 'P10');
  assert.equal(c.urgent, false);
});

test('invalid step text from an agent is dropped', () => {
  const b = board([{ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'Stop', status: { status: 'needs-human', step: 'P7 / P8', next: 'Read plan' } }]);
  const c = b.cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.step, null);
  assert.equal(c.reason, 'Read plan');
});

test('stale status keeps the previous step but not its column', () => {
  const b = board([
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'UserPromptSubmit' },
    { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'Stop', statusMtime: '2026-11-29T09:00:00Z', status: { status: 'waiting-others', step: 'P10', next: 'Wait for QA', skill: 'test-assistant', mode: 'checklist' } },
  ]);
  const c = b.cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.column, 'you');
  assert.equal(c.step, 'P10');
  assert.equal(c.reason, 'AI đã dừng · P10 · Wait for QA');
  assert.equal(c.blocked, false);
});

test('Stop without status keeps the previous step (AC-1/2/3); other tasks unaffected; idle notice keeps it', () => {
  const events = [
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'Stop', statusMtime: '2026-11-29T09:59:00Z', status: { status: 'needs-human', step: 'P7', next: 'Review PLAN.md', skill: 'plan-writer', mode: 'write' } },
    { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'UserPromptSubmit' },
    { ts: '2026-11-29T10:10:00Z', task: 'ABC-101', event: 'Stop' },
    { ts: '2026-11-29T10:10:00Z', task: 'ABC-102', event: 'Stop' },
  ];
  let c = board(events).cards.find((x) => x.key === 'ABC-101')!;
  assert.deepEqual([c.column, c.step, c.skill, c.mode], ['you', 'P7', 'plan-writer', 'write']);
  assert.equal(c.reason, 'AI đã dừng · P7 · Review PLAN.md');
  assert.equal(suggestAction(c), 'review');
  const other = board(events).cards.find((x) => x.key === 'ABC-102')!;
  assert.deepEqual([other.step, other.reason], [null, 'AI đã dừng']);
  const idle = { ts: '2026-11-29T10:11:00Z', task: 'ABC-101', event: 'Notification', message: 'Claude is waiting for your input' };
  c = board([...events, idle]).cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.step, 'P7');
});

test('findings from the status line reach the card and survive a Stop without status (WM-16)', () => {
  const findings = { blocker: 0, major: 0, minor: 0, nit: 2 };
  const events = [
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'Stop', statusMtime: '2026-11-29T09:59:00Z', status: { status: 'needs-human', step: 'P8', skill: 'reviewer', mode: 'self', target: 'code', findings } },
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-102', event: 'Stop', status: { status: 'needs-human', step: 'P8', skill: 'code-implementer', mode: 'implement' } },
  ];
  let c = board(events).cards.find((x) => x.key === 'ABC-101')!;
  assert.deepEqual(c.findings, findings);
  assert.equal(suggestAction(c), 'test-checklist');
  assert.equal(board(events).cards.find((x) => x.key === 'ABC-102')!.findings, null);
  c = board([
    ...events,
    { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'UserPromptSubmit' },
    { ts: '2026-11-29T10:10:00Z', task: 'ABC-101', event: 'Stop' },
  ]).cards.find((x) => x.key === 'ABC-101')!;
  assert.deepEqual(c.findings, findings);
  assert.equal(suggestAction(c), 'test-checklist');
});

test('reviewer target from the status line reaches the card and survives a Stop without status', () => {
  const events = [{ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'Stop', statusMtime: '2026-11-29T09:59:00Z', status: { status: 'needs-human', step: 'P7', skill: 'reviewer', mode: 'self', target: 'plan' } }];
  assert.equal(board(events).cards.find((x) => x.key === 'ABC-101')!.target, 'plan');
  assert.equal(board(events).cards.find((x) => x.key === 'ABC-102')!.target, null);
  const afterBareStop = [...events, { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'UserPromptSubmit' }, { ts: '2026-11-29T10:10:00Z', task: 'ABC-101', event: 'Stop' }];
  assert.equal(board(afterBareStop).cards.find((x) => x.key === 'ABC-101')!.target, 'plan');
});

test('size from the status line reaches the card and survives a Stop without status (WM-17)', () => {
  const events = [
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'Stop', statusMtime: '2026-11-29T09:59:00Z', status: { status: 'needs-human', step: 'P2', skill: 'requirement-analyzer', mode: 'analyze', size: 'S' } },
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-102', event: 'Stop', status: { status: 'needs-human', step: 'P2', skill: 'requirement-analyzer', mode: 'analyze' } },
  ];
  let c = board(events).cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.size, 'S');
  assert.equal(suggestAction(c), 'plan');
  const other = board(events).cards.find((x) => x.key === 'ABC-102')!;
  assert.equal(other.size, null);
  assert.equal(suggestAction(other), 'options');
  c = board([
    ...events,
    { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'UserPromptSubmit' },
    { ts: '2026-11-29T10:10:00Z', task: 'ABC-101', event: 'Stop' },
  ]).cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.size, 'S');
  assert.equal(suggestAction(c), 'plan');
});

test('time fields: seconds → hours, dates passed through (WM-19)', () => {
  const issues: RawIssue[] = [
    { key: 'X-1', summary: 'T', subtask: false, statusCategory: 'new', oe: 28800, remaining: 10800, logged: 0, loggedTotal: 7200, due: '2026-12-03', start: '2026-11-30' },
    { key: 'X-2', summary: 'U', subtask: false, statusCategory: 'new' },
  ];
  const [a, b] = board([], issues).cards as [Card, Card];
  assert.deepEqual([a.oe, a.remaining, a.logged, a.loggedTotal, a.due, a.start], [8, 3, 0, 2, '2026-12-03', '2026-11-30']);
  assert.deepEqual([b.oe, b.remaining, b.logged, b.loggedTotal, b.due, b.start, b.analyzerSize], [null, null, null, null, null, null, null]);
});

test('a worklog event after a move leaves the column and since unchanged (WM-20)', () => {
  const move = { ts: '2026-11-29T10:00:00Z', task: 'ABC-102', event: 'move', column: 'doing' };
  const worklog = { ts: '2026-11-29T11:00:00Z', source: 'board', event: 'worklog', task: 'ABC-102', date: '2026-11-29', minutes: 60 };
  assert.deepEqual(board([move, worklog]), board([move]));
});

test('analyzerSize: kept after later skills and stale status (WM-19)', () => {
  const analyzer = (task: string, size: string): BoardEvent => ({ ts: '2026-11-29T10:00:00Z', task, event: 'Stop', statusMtime: '2026-11-29T09:59:00Z', status: { status: 'needs-human', step: 'P2', skill: 'requirement-analyzer', mode: 'analyze', size } });
  const designer = { ts: '2026-11-29T11:00:00Z', task: 'ABC-101', event: 'Stop', statusMtime: '2026-11-29T10:59:00Z', status: { status: 'needs-human', step: 'P3', skill: 'solution-designer', mode: 'options' } };
  let c = board([analyzer('ABC-101', 'M'), designer]).cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.analyzerSize, 'M');
  assert.equal(c.size, null, 'card.size follows the newest status line');

  // The analyzer line is older than the current prompt: the status is ignored, the size is not.
  const prompt = { ts: '2026-11-29T10:05:00Z', task: 'ABC-102', event: 'UserPromptSubmit' };
  const staleStop = { ...analyzer('ABC-102', 'S'), ts: '2026-11-29T10:10:00Z' };
  c = board([prompt, staleStop]).cards.find((x) => x.key === 'ABC-102')!;
  assert.equal(c.analyzerSize, 'S');
});

test('a days-off event (no task) changes nothing (WM-19)', () => {
  assert.deepEqual(board([{ ts: '2026-11-29T10:00:00Z', source: 'board', event: 'days-off', week: '2026-11-30', days: ['2026-12-01'] } as unknown as BoardEvent]), board());
});

test('run-end without status keeps the previous step and its own reason / blocked (AC-4)', () => {
  const stop = (task: string): BoardEvent => ({ ts: '2026-11-29T10:00:00Z', task, event: 'Stop', statusMtime: '2026-11-29T09:59:00Z', status: { status: 'needs-human', step: 'P7', skill: 'plan-writer', mode: 'write' } });
  const start = (task: string): BoardEvent => ({ ts: '2026-11-29T10:01:00Z', task, event: 'run-start', action: 'implement', harness: 'claude' });
  const b = board([
    stop('ABC-101'), start('ABC-101'), { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'run-end', action: 'implement', exitCode: 0 },
    stop('ABC-103'), start('ABC-103'), { ts: '2026-11-29T10:05:00Z', task: 'ABC-103', event: 'run-end', action: 'implement', exitCode: 1 },
  ]);
  const c = Object.fromEntries(b.cards.map((x) => [x.key, x]));
  assert.equal(c['ABC-101']!.step, 'P7');
  assert.match(c['ABC-101']!.reason!, /không có status/);
  assert.equal(c['ABC-101']!.blocked, false);
  assert.deepEqual([c['ABC-103']!.step, c['ABC-103']!.blocked], ['P7', true]);
  assert.match(c['ABC-103']!.reason!, /exit 1/);
});

test('newer status wins; an older stale status never replaces it (AC-5); move keeps it', () => {
  const p4 = { ts: '2026-11-29T09:00:00Z', task: 'ABC-101', event: 'Stop', statusMtime: '2026-11-29T08:59:00Z', status: { status: 'needs-human', step: 'P4' } };
  const p7 = { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'run-end', exitCode: 0, statusMtime: '2026-11-29T10:04:00Z', status: { status: 'needs-human', step: 'P7' } };
  const prompt = { ts: '2026-11-29T10:10:00Z', task: 'ABC-101', event: 'UserPromptSubmit' };
  const bare = { ts: '2026-11-29T10:15:00Z', task: 'ABC-101', event: 'Stop' };
  // Chat in another checkout whose status.jsonl still ends with an older P2 line.
  const staleP2 = { ...bare, statusMtime: '2026-11-29T09:00:00Z', status: { status: 'needs-human', step: 'P2' } };
  const move = { ts: '2026-11-29T10:12:00Z', task: 'ABC-101', event: 'move', column: 'doing' };
  const step = (events: BoardEvent[]) => board(events).cards.find((x) => x.key === 'ABC-101')!.step;
  assert.equal(step([p4, p7, prompt, bare]), 'P7');
  assert.equal(step([p7, prompt, staleP2]), 'P7');
  assert.equal(step([p7, prompt, move, bare]), 'P7');
  // Older hooks logged no statusMtime: the event ts stands in, so a newer such status still replaces P4.
  const { statusMtime, ...p7NoMtime } = p7;
  assert.equal(step([p4, p7NoMtime, prompt, bare]), 'P7');
});

test('runner events: start -> AI column, end -> status / error / canceled', () => {
  const start = (task: string): BoardEvent => ({ ts: '2026-11-29T10:00:00Z', task, event: 'run-start', action: 'plan', harness: 'gemini' });
  const b = board([
    start('ABC-101'), { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'run-end', exitCode: 0, statusMtime: '2026-11-29T10:04:00Z', status: { status: 'needs-human', step: 'P7' } },
    start('ABC-102'), { ts: '2026-11-29T10:05:00Z', task: 'ABC-102', event: 'run-end', exitCode: 1 },
    start('ABC-103'), { ts: '2026-11-29T10:05:00Z', task: 'ABC-103', event: 'run-end', exitCode: 1, canceled: true },
    start('ABC-105'),
  ]);
  const c = Object.fromEntries(b.cards.map((x) => [x.key, x]));
  assert.deepEqual([c['ABC-101']!.column, c['ABC-101']!.step], ['you', 'P7']);
  assert.equal(c['ABC-102']!.blocked, true);
  assert.match(c['ABC-103']!.reason!, /huỷ/);
  assert.deepEqual([c['ABC-105']!.column, c['ABC-105']!.reason], ['ai', '▶ Plan · gemini']);
});

test('usage-limit run-end -> you, not blocked, reset text verbatim', () => {
  const start = (task: string): BoardEvent => ({ ts: '2026-11-29T10:00:00Z', task, event: 'run-start', action: 'implement', harness: 'claude' });
  const b = board([
    start('ABC-101'), { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'run-end', exitCode: 1, limit: { resets: '2:30am (Asia/Ho_Chi_Minh)' } },
    start('ABC-102'), { ts: '2026-11-29T10:05:00Z', task: 'ABC-102', event: 'run-end', exitCode: 1, limit: { resets: null } },
  ]);
  const c = Object.fromEntries(b.cards.map((x) => [x.key, x]));
  assert.deepEqual([c['ABC-101']!.column, c['ABC-101']!.blocked, c['ABC-101']!.reason], ['you', false, 'Hết quota harness — reset 2:30am (Asia/Ho_Chi_Minh)']);
  assert.deepEqual([c['ABC-102']!.blocked, c['ABC-102']!.reason], [false, 'Hết quota harness — thử lại sau']);
});

test('typical duration: median of the last 10 successful runs of one action; fewer than 3 -> null', () => {
  const run = (task: string, start: string, end: string, extra: Record<string, unknown> = {}): BoardEvent[] => [
    { ts: start, task, event: 'run-start', action: 'implement', harness: 'claude' },
    { ts: end, task, event: 'run-end', action: 'implement', harness: 'claude', exitCode: 0, ...extra },
  ];
  const three = [
    ...run('ABC-201', '2026-11-29T10:00:00Z', '2026-11-29T10:00:10Z'),
    ...run('ABC-202', '2026-11-29T10:00:00Z', '2026-11-29T10:00:40Z'),
    ...run('ABC-203', '2026-11-29T10:00:00Z', '2026-11-29T10:00:30Z'),
  ];
  assert.equal(typicalDuration(three, 'implement'), 30000);
  assert.equal(typicalDuration(three, 'plan'), null, 'other action');
  assert.equal(typicalDuration(three.slice(0, 4), 'implement'), null, '2 samples');
  const skipped = [
    ...three,
    ...run('ABC-204', '2026-11-29T10:00:00Z', '2026-11-29T10:00:01Z', { exitCode: 1 }),
    ...run('ABC-205', '2026-11-29T10:00:00Z', '2026-11-29T10:00:02Z', { canceled: true }),
    ...run('ABC-206', '2026-11-29T10:00:00Z', '2026-11-29T10:00:02Z', { timedOut: true }),
  ];
  assert.equal(typicalDuration(skipped, 'implement'), 30000, 'failed, canceled and timed-out runs are not samples');
  const many = Array.from({ length: 12 }, (_, i) => run(`ABC-3${String(i).padStart(2, '0')}`, '2026-11-29T10:00:00Z', `2026-11-29T10:00:${String(i + 1).padStart(2, '0')}Z`)).flat();
  assert.equal(typicalDuration(many, 'implement'), 7500, 'last 10 samples only: 3..12 s -> 7.5 s');
});

test('lastRun: newest run-end per card with outcome, last step, reason/hint and next/output', () => {
  const start = (task: string, ts: string): BoardEvent => ({ ts, task, event: 'run-start', action: 'implement', harness: 'claude' });
  const events: BoardEvent[] = [
    start('ABC-101', '2026-11-29T10:00:00Z'),
    { ts: '2026-11-29T10:03:00Z', task: 'ABC-101', event: 'run-end', action: 'implement', harness: 'claude', exitCode: 0, statusMtime: '2026-11-29T10:02:00Z', status: { status: 'needs-human', next: 'review', output: 'PLAN.md' }, steps: [{ step: 1, of: 4 }, { step: 2, of: 4 }] },
    start('ABC-101', '2026-11-29T10:10:00Z'),
    { ts: '2026-11-29T10:12:00Z', task: 'ABC-101', event: 'run-end', action: 'implement', harness: 'claude', exitCode: 1, failReason: 'Hết quota harness', failHint: 'Đăng nhập lại CLI claude rồi chạy lại', steps: [{ step: 3, of: 4 }] },
    start('ABC-102', '2026-11-29T10:00:00Z'),
    { ts: '2026-11-29T10:05:00Z', task: 'ABC-102', event: 'run-end', action: 'plan', exitCode: 0 },
    { ts: '2026-11-29T10:06:00Z', task: 'ABC-103', event: 'run-end', action: 'analyze', exitCode: 1, canceled: true },
    start('ABC-104', '2026-11-29T10:00:00Z'),
    { ts: '2026-11-29T10:06:00Z', task: 'ABC-104', event: 'run-end', action: 'analyze', exitCode: 1, failReason: 'boom' },
  ];
  const c = Object.fromEntries(board(events).cards.map((x) => [x.key, x]));
  assert.deepEqual(c['ABC-101']!.lastRun, {
    action: 'implement', harness: 'claude', startedAt: '2026-11-29T10:10:00Z', endedAt: '2026-11-29T10:12:00Z',
    outcome: 'failed', steps: { step: 3, of: 4 }, reason: 'Hết quota harness', hint: 'Đăng nhập lại CLI claude rồi chạy lại', next: null, output: null,
  });
  assert.equal(c['ABC-102']!.lastRun?.outcome, 'done');
  assert.equal(c['ABC-102']!.lastRun?.steps, null);
  assert.equal(c['ABC-103']!.lastRun?.outcome, 'canceled');
  assert.equal(c['ABC-104']!.lastRun?.outcome, 'failed');
  assert.equal(c['ABC-105']!.lastRun, null, 'never ran');
});

test('local events promote a Jira To Do task (Jira lags behind)', () => {
  const b = board([{ ts: '2026-11-29T10:00:00Z', task: 'ABC-102', event: 'move', column: 'doing' }]);
  assert.equal(col(b, 'ABC-102'), 'doing');
});

test('WIP: 3rd card is blocked, moves inside the WIP area are fine', () => {
  const b = board();
  const refused = canMove(b, 'ABC-102', 'doing');
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'Đã đủ 2 slot. Xong hoặc đánh dấu 1 việc "đang chờ" trước.');
  assert.equal(canMove(b, 'ABC-101', 'you').ok, true);
  assert.equal(canMove(b, 'ABC-102', 'done').ok, true);
});

test('WIP: at most one review even when a slot is free', () => {
  const issues = mock.issues.map((i) => (i.key === 'ABC-101' ? { ...i, statusCategory: 'new' as const } : i));
  const extraReview: RawIssue = { key: 'ABC-121', summary: 'Review Implement — ABC-099', subtask: true, statusCategory: 'new' };
  const b = board([], [...issues, extraReview]);
  assert.equal(b.wip.slots, 1);
  const r = canMove(b, 'ABC-121', 'doing');
  assert.equal(r.ok, false);
  assert.match(r.reason!, /review/i);
  assert.equal(canMove(b, 'ABC-102', 'doing').ok, true);
});

test('wait on/off: from todo or ai it parks in doing, from you or doing it stays', () => {
  const waitOn = (task: string, ts: string, reason?: string): BoardEvent => ({ ts, task, event: 'wait', on: true, ...(reason !== undefined && { reason }) });
  const waitOff = (task: string, ts: string): BoardEvent => ({ ts, task, event: 'wait', on: false });
  const cardOf = (events: BoardEvent[], key = 'ABC-102') => board(events).cards.find((c) => c.key === key)!;

  let c = cardOf([waitOn('ABC-102', '2026-11-29T10:00:00Z', 'Chờ BA trả lời')]);
  assert.deepEqual([c.column, c.waiting], ['doing', { reason: 'Chờ BA trả lời', since: '2026-11-29T10:00:00Z' }]);
  c = cardOf([waitOn('ABC-102', '2026-11-29T10:00:00Z', '  ')]);
  assert.equal(c.waiting?.reason, 'Chờ người khác', 'blank reason falls back');

  c = cardOf([waitOn('ABC-102', '2026-11-29T10:00:00Z'), waitOff('ABC-102', '2026-11-29T10:05:00Z')]);
  assert.deepEqual([c.column, c.waiting], ['doing', null], 'wait off keeps the column');

  c = cardOf([
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-103', event: 'prompt' },
    waitOn('ABC-103', '2026-11-29T10:05:00Z'),
  ], 'ABC-103');
  assert.equal(c.column, 'doing', 'from ai it parks in doing');

  c = cardOf([
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-103', event: 'Stop' },
    waitOn('ABC-103', '2026-11-29T10:05:00Z'),
  ], 'ABC-103');
  assert.deepEqual([c.column, c.waiting?.reason], ['you', 'Chờ người khác'], 'from you it stays');
});

test('wait is cleared by a later prompt, run-start, or a move to done / todo', () => {
  const waited: BoardEvent = { ts: '2026-11-29T10:00:00Z', task: 'ABC-102', event: 'wait', on: true, reason: 'Chờ review' };
  const check = (event: BoardEvent, column: string) => {
    const c = board([waited, event]).cards.find((x) => x.key === 'ABC-102')!;
    assert.deepEqual([c.column, c.waiting], [column, null]);
  };
  check({ ts: '2026-11-29T10:05:00Z', task: 'ABC-102', event: 'prompt' }, 'ai');
  check({ ts: '2026-11-29T10:05:00Z', task: 'ABC-102', event: 'run-start', action: 'analyze', harness: 'claude' }, 'ai');
  check({ ts: '2026-11-29T10:05:00Z', task: 'ABC-102', event: 'move', column: 'done' }, 'done');
  check({ ts: '2026-11-29T10:05:00Z', task: 'ABC-102', event: 'move', column: 'todo' }, 'todo');
});

test('legacy move to the removed others column parks the card waiting, never fails', () => {
  const c = board([{ ts: '2026-11-29T10:00:00Z', task: 'ABC-102', event: 'move', column: 'others' }]).cards.find((x) => x.key === 'ABC-102')!;
  assert.deepEqual([c.column, c.waiting], ['doing', { reason: 'Chờ người khác', since: '2026-11-29T10:00:00Z' }]);
});

test('waiting cards free a WIP slot and sort last inside their column', () => {
  const b = board([{ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'wait', on: true, reason: 'Chờ BA' }]);
  assert.equal(b.wip.slots, 1, 'the waiting card is not counted');
  assert.equal(canMove(b, 'ABC-102', 'doing').ok, true);
  assert.deepEqual(b.cards.filter((c) => c.column === 'doing').map((c) => c.key), ['ABC-111', 'ABC-101']);
});

test('"Chờ bạn" priority: blocked > approvals > rest', () => {
  const b = board([
    { ts: '2026-11-29T09:00:00Z', task: 'ABC-102', event: 'Stop' },
    { ts: '2026-11-29T09:10:00Z', task: 'ABC-103', event: 'Stop', status: { status: 'needs-human', step: 'P7' } },
    { ts: '2026-11-29T09:30:00Z', task: 'ABC-101', event: 'Stop', status: { status: 'blocked' } },
  ]);
  assert.deepEqual(b.cards.filter((c) => c.column === 'you').map((c) => c.key), ['ABC-101', 'ABC-103', 'ABC-102']);
});

test('task key from branch name', () => {
  assert.equal(taskKeyFromBranch('feature/ABC-123-login'), 'ABC-123');
  assert.equal(taskKeyFromBranch('fix/abc-9'), 'ABC-9');
  assert.equal(taskKeyFromBranch('main'), null);
});

test('baLinks: Confluence URLs from a wiki string or ADF, deduped, BA / BA n labels', () => {
  assert.deepEqual(baLinks(null), []);
  assert.deepEqual(baLinks('no links, only https://figma.com/file/1'), []);
  assert.deepEqual(baLinks('See [spec|https://x.atlassian.net/wiki/spaces/S/pages/1/Spec].'), [{ label: 'BA', href: 'https://x.atlassian.net/wiki/spaces/S/pages/1/Spec' }]);
  const adf = { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'inlineCard', attrs: { url: 'https://x.atlassian.net/wiki/x/AbC' } },
    { type: 'text', text: 'again https://x.atlassian.net/wiki/x/AbC, and https://x.atlassian.net/wiki/spaces/S/pages/2' },
  ] }] };
  assert.deepEqual(baLinks(adf).map((d) => [d.label, d.href]), [
    ['BA 1', 'https://x.atlassian.net/wiki/x/AbC'],
    ['BA 2', 'https://x.atlassian.net/wiki/spaces/S/pages/2'],
  ]);
  const nl = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Spec https://x.atlassian.net/wiki/x/AbC\nnext line' }] }] };
  assert.deepEqual(baLinks(nl).map((d) => d.href), ['https://x.atlassian.net/wiki/x/AbC'], 'newline in an ADF text node ends the URL');
});

test('cards carry BA links and the repo dir of the latest event (root over cwd)', () => {
  const b = board([
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'run-start', cwd: '/wt/ABC-101' },
    { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'Stop', root: '/repo', cwd: '/repo/src' },
  ]);
  const c = b.cards.find((x) => x.key === 'ABC-101')!;
  assert.equal(c.cwd, '/repo');
  assert.deepEqual(c.docs.map((d) => d.label), ['BA 1', 'BA 2']);
  assert.deepEqual(b.cards.find((x) => x.key === 'ABC-103')!.docs, []);
  assert.equal(b.cards.find((x) => x.key === 'ABC-103')!.cwd, null);
});

test('card url: only http(s) from the issue; javascript: falls back to the jiraBase link or null', () => {
  const issue = (url: string): RawIssue[] => [{ key: 'ABC-7', summary: 'Task', subtask: false, statusCategory: 'new', url }];
  const withBase = buildBoard({ sprint: null, issues: issue('javascript:alert(1)'), events: [], jiraBase: 'https://jira.example/' });
  assert.equal(withBase.cards[0]!.url, 'https://jira.example/browse/ABC-7');
  const noBase = buildBoard({ sprint: null, issues: issue('javascript:alert(1)'), events: [] });
  assert.equal(noBase.cards[0]!.url, null);
  const good = buildBoard({ sprint: null, issues: issue('https://jira.example/browse/ABC-7'), events: [] });
  assert.equal(good.cards[0]!.url, 'https://jira.example/browse/ABC-7');
});

// Sub-task phases: Analyze / Design / Implement / Self test attach to their Task card.
const sub = (key: string, summary: string, statusCategory: StatusCategory, parentKey: string, extra: Partial<RawIssue> = {}): RawIssue => ({ key, summary, subtask: true, statusCategory, parentKey, ...extra });
const task = (key: string, statusCategory: StatusCategory = 'indeterminate'): RawIssue => ({ key, summary: `Task ${key}`, subtask: false, statusCategory });
const phaseIssues: RawIssue[] = [
  task('P-1'),
  sub('P-2', 'Analyze login', 'done', 'P-1', { oe: 3600, remaining: 0, logged: 3600, url: 'https://jira.example/browse/P-2' }),
  sub('P-3', 'Design login', 'done', 'P-1'),
  sub('P-4', 'Implement login', 'indeterminate', 'P-1', { oe: 7200, remaining: 3600, logged: 1800 }),
  sub('P-5', 'Self test login', 'new', 'P-1'),
  sub('P-6', 'Fix Review Implement', 'indeterminate', 'P-1'),
  sub('P-7', 'Implement fix for login', 'new', 'P-1'),
  sub('P-8', 'Review Implement — P-9 avatar', 'indeterminate', 'P-1'),
  sub('P-9', 'Orphan analyze', 'done', 'NOPE-1'),
];
const phaseCard = (b: Board, key = 'P-1') => b.cards.find((c) => c.key === key)!;

test('phases: attached to the parent card in phase order, fix / review / unknown parent ignored', () => {
  const b = buildBoard({ sprint: {} as Sprint, issues: phaseIssues, events: [] });
  const card = phaseCard(b);
  assert.deepEqual(card.phases.map((p) => [p.id, p.key]), [['analyze', 'P-2'], ['design', 'P-3'], ['implement', 'P-4'], ['selftest', 'P-5']]);
  const analyze = card.phases[0]!;
  assert.equal(analyze.label, 'Analyze');
  assert.equal(analyze.title, 'Analyze login');
  assert.equal(analyze.statusCategory, 'done');
  assert.equal(analyze.url, 'https://jira.example/browse/P-2');
  assert.equal(card.phases[2]!.oe, 2, 'oe in hours');
  assert.equal(card.phases[2]!.remaining, 1);
  assert.equal(card.phases[2]!.logged, 0.5);
  assert.deepEqual(b.cards.map((c) => c.key), ['P-1', 'P-8'], 'phase sub-tasks never become cards (P-8 is the review)');
  assert.equal(b.cards.some((c) => c.key === 'P-6' || c.key === 'P-7' || c.key === 'P-9'), false);
});

test('phases: review sub-task still a review card and not a phase', () => {
  const b = buildBoard({ sprint: {} as Sprint, issues: phaseIssues, events: [] });
  assert.equal(classify(phaseIssues[7]!), 'review');
  assert.equal(b.cards.find((c) => c.key === 'P-8')!.type, 'review');
  assert.equal(phaseCard(b).phases.some((p) => p.key === 'P-8'), false);
});

test('phases: two sub-tasks of the same phase are both kept, ordered by key', () => {
  const issues = [task('Q-1'), sub('Q-12', 'Design v2', 'new', 'Q-1'), sub('Q-3', 'Design v1', 'done', 'Q-1')];
  const card = phaseCard(buildBoard({ sprint: {} as Sprint, issues, events: [] }), 'Q-1');
  assert.deepEqual(card.phases.map((p) => p.key), ['Q-3', 'Q-12']);
});

test('phases: phase from the step (STEP_PHASE) when that phase exists on the card', () => {
  assert.equal(STEP_PHASE.P7, 'implement');
  const ev = [{ task: 'P-1', ts: '2026-11-30T10:00:00Z', event: 'stop', status: { status: 'needs-human', step: 'P9', next: 'Chạy thử' } }];
  const card = phaseCard(buildBoard({ sprint: {} as Sprint, issues: phaseIssues, events: ev }));
  assert.equal(card.step, 'P9');
  assert.equal(card.phase, 'implement', 'P9 = chạy với BE thật, việc của sub-task Implement');
  assert.equal(card.stepLabel, 'Chạy với BE thật');
});

test('phases: step phase missing on the card falls back to the first In Progress phase', () => {
  const issues = [task('R-1'), sub('R-2', 'Analyze x', 'done', 'R-1'), sub('R-3', 'Implement x', 'indeterminate', 'R-1'), sub('R-4', 'Self test x', 'new', 'R-1')];
  const ev = [{ task: 'R-1', ts: '2026-11-30T10:00:00Z', event: 'stop', status: { status: 'needs-human', step: 'P3' } }];
  const card = phaseCard(buildBoard({ sprint: {} as Sprint, issues, events: ev }), 'R-1');
  assert.equal(card.phase, 'implement', 'P3 -> design is missing, so the in-progress phase');
});

test('phases: no in-progress phase and no step phase -> null; no sub-tasks -> empty list', () => {
  const issues = [task('S-1'), sub('S-2', 'Analyze y', 'done', 'S-1'), sub('S-3', 'Design y', 'new', 'S-1')];
  const card = phaseCard(buildBoard({ sprint: {} as Sprint, issues, events: [] }), 'S-1');
  assert.equal(card.phase, null);
  assert.equal(card.phaseHint, null);
  const bare = phaseCard(buildBoard({ sprint: {} as Sprint, issues: [task('S-9')], events: [] }), 'S-9');
  assert.deepEqual(bare.phases, []);
  assert.equal(bare.phase, null);
  assert.equal(bare.stepLabel, null);
});

test('stepLabel: known step gives its label, unknown or missing step gives null', () => {
  assert.equal(STEP_LABELS.P1, 'Nhận yêu cầu');
  assert.equal(STEP_LABELS.R5, 'Quyết định PR');
  const ev = (step: string): BoardEvent[] => [{ task: 'P-1', ts: '2026-11-30T10:00:00Z', event: 'stop', status: { status: 'needs-human', step } }];
  assert.equal(phaseCard(buildBoard({ sprint: {} as Sprint, issues: phaseIssues, events: ev('P4') })).stepLabel, 'Duyệt design');
  assert.equal(phaseCard(buildBoard({ sprint: {} as Sprint, issues: phaseIssues, events: ev('X6') })).stepLabel, null, 'X steps have no label');
  assert.equal(phaseCard(buildBoard({ sprint: {} as Sprint, issues: phaseIssues, events: [] })).stepLabel, null);
});

test('ACTION_PHASE: lean action ids; review has no phase of its own', () => {
  assert.deepEqual(ACTION_PHASE, { analyze: 'analyze', options: 'design', design: 'design', plan: 'implement', implement: 'implement', 'test-checklist': 'selftest' });
});

test('phaseHint: current phase not started on Jira', () => {
  // Implement is the step, Implement sub-task still To Do, Analyze and Design done.
  const issues = [task('H-1'), sub('H-2', 'Analyze z', 'done', 'H-1'), sub('H-3', 'Design z', 'done', 'H-1'), sub('H-4', 'Implement z', 'new', 'H-1')];
  const ev = [{ task: 'H-1', ts: '2026-11-30T10:00:00Z', event: 'stop', status: { status: 'needs-human', step: 'P7' } }];
  const card = phaseCard(buildBoard({ sprint: {} as Sprint, issues, events: ev }), 'H-1');
  assert.equal(card.phase, 'implement');
  assert.equal(card.phaseHint, 'Implement chưa In Progress trên Jira');
});

test('phaseHint: an earlier phase is not Done yet (first one reported)', () => {
  const issues = [task('H-5'), sub('H-6', 'Analyze z', 'indeterminate', 'H-5'), sub('H-7', 'Design z', 'indeterminate', 'H-5'), sub('H-8', 'Implement z', 'indeterminate', 'H-5')];
  const ev = [{ task: 'H-5', ts: '2026-11-30T10:00:00Z', event: 'stop', status: { status: 'needs-human', step: 'P7' } }];
  const card = phaseCard(buildBoard({ sprint: {} as Sprint, issues, events: ev }), 'H-5');
  assert.equal(card.phase, 'implement');
  assert.equal(card.phaseHint, 'Analyze chưa Done trên Jira');
});

test('phaseHint: none when the current phase is in progress and earlier ones are done', () => {
  const b = buildBoard({ sprint: {} as Sprint, issues: phaseIssues, events: [] });
  assert.equal(phaseCard(b).phase, 'implement');
  assert.equal(phaseCard(b).phaseHint, null);
});

test('phases: JIRA_PHASES-style override via classifyOpts.phases', () => {
  const opts = { reviewRegex: /review/i, parentReviewRegex: /^review/i, excludeRegex: /fix/i, phases: parsePhases('Dev=dev|coding;QA=qa|test') };
  const issues = [task('O-1'), sub('O-2', 'Coding part', 'done', 'O-1'), sub('O-3', 'QA pass', 'new', 'O-1'), sub('O-4', 'Analyze it', 'done', 'O-1')];
  const card = phaseCard(buildBoard({ sprint: {} as Sprint, issues, events: [], classifyOpts: opts }), 'O-1');
  assert.deepEqual(card.phases.map((p) => [p.id, p.label, p.key]), [['dev', 'Dev', 'O-2'], ['qa', 'QA', 'O-3']]);
  assert.equal(card.phase, null, 'STEP_PHASE ids do not exist here, no step: no indeterminate phase');
});

test('parsePhases: labels to ids, regex flag, bad input throws', () => {
  const p = parsePhases('Self test=self[\\s-]?test|integrat;Analyze=analy[sz]');
  assert.deepEqual(p.map((x) => [x.id, x.label]), [['selftest', 'Self test'], ['analyze', 'Analyze']]);
  assert.equal(p[0]!.re.test('SELF-TEST login'), true, 'case-insensitive');
  assert.throws(() => parsePhases('Bad=(unclosed'), /bad regex for Bad/);
  assert.throws(() => parsePhases('NoEquals'), /Label=regex/);
  assert.throws(() => parsePhases('   ;  '), /no phases/);
});

test('run-end timedOut: Chờ bạn, blocked, with the timeout reason (before the canceled branch)', () => {
  assert.deepEqual(columnFromEvent({ event: 'run-end', action: 'implement', exitCode: null, timedOut: true, canceled: false }),
    { column: 'you', reason: 'Quá thời gian — đã dừng Code', blocked: true });
  assert.equal(columnFromEvent({ event: 'run-end', action: 'implement', exitCode: null, canceled: true })!.reason, 'Đã huỷ Code');
});

test('card reasons use the action label, and an unknown action id is shown as it is', () => {
  assert.equal(columnFromEvent({ event: 'run-start', action: 'analyze', harness: 'claude' })!.reason, '▶ Phân tích · claude');
  assert.equal(columnFromEvent({ event: 'run-end', action: 'analyze', exitCode: 0 })!.reason, 'Phân tích xong (không có status) — xem Tiến độ');
  assert.equal(columnFromEvent({ event: 'run-start', action: 'custom-step', harness: 'claude' })!.reason, '▶ custom-step · claude');
});

test('stallInfo: a hook prompt older than stallMin -> minutes; fresh, runner run, other column, manual move, no time -> null', () => {
  const now = Date.parse('2026-11-30T10:00:00Z');
  const prompt = { key: 'ABC-1', column: 'ai', reason: 'AI đang chạy', since: '2026-11-30T09:30:00Z' };
  assert.deepEqual(stallInfo(prompt, now, 20), { minutes: 30 });
  assert.equal(stallInfo({ ...prompt, since: '2026-11-30T09:50:00Z' }, now, 20), null, 'fresh prompt');
  assert.equal(stallInfo({ ...prompt, reason: '▶ Phân tích · claude' }, now, 20), null, 'runner run');
  assert.equal(stallInfo({ ...prompt, column: 'you' }, now, 20), null, 'column not ai');
  assert.equal(stallInfo({ ...prompt, reason: 'Bạn chuyển tay' }, now, 20), null, 'manual move to ai');
  assert.equal(stallInfo({ ...prompt, since: null }, now, 20), null, 'no time');
});

// Proposed sub-task status changes (WM-26): earlier phases not Done -> done, the current phase still To Do -> indeterminate.
test('proposals: earlier phase not Done -> done, current phase To Do -> indeterminate (in phase order)', () => {
  const issues = [task('Q-1'), sub('Q-2', 'Analyze x', 'done', 'Q-1'), sub('Q-3', 'Design x', 'indeterminate', 'Q-1'), sub('Q-4', 'Implement x', 'new', 'Q-1')];
  const ev = [{ task: 'Q-1', ts: '2026-11-30T10:00:00Z', event: 'stop', status: { status: 'needs-human', step: 'P8' } }];
  const card = phaseCard(buildBoard({ sprint: {} as Sprint, issues, events: ev }), 'Q-1');
  assert.equal(card.phase, 'implement');
  assert.deepEqual(card.proposals!, [
    { issue: 'Q-4', label: 'Implement', to: 'indeterminate' },
  ], 'Design is not proposed Done while the design review is open (no designReady)');
});

test('proposals: an earlier phase still To Do is proposed Done too', () => {
  const issues = [task('Q-1'), sub('Q-2', 'Analyze x', 'new', 'Q-1'), sub('Q-3', 'Implement x', 'indeterminate', 'Q-1')];
  const card = phaseCard(buildBoard({ sprint: {} as Sprint, issues, events: [] }), 'Q-1');
  assert.equal(card.phase, 'implement');
  assert.deepEqual(card.proposals!, [{ issue: 'Q-2', label: 'Analyze', to: 'done' }]);
});

test('proposals: none when the phases are consistent, none without a phase', () => {
  const consistent = [task('Q-1'), sub('Q-2', 'Analyze x', 'done', 'Q-1'), sub('Q-3', 'Design x', 'done', 'Q-1'), sub('Q-4', 'Implement x', 'indeterminate', 'Q-1'), sub('Q-5', 'Self test x', 'new', 'Q-1')];
  assert.deepEqual(phaseCard(buildBoard({ sprint: {} as Sprint, issues: consistent, events: [] }), 'Q-1').proposals!, []);
  const noPhase = [task('Q-9'), sub('Q-10', 'Analyze x', 'new', 'Q-9'), sub('Q-11', 'Implement x', 'new', 'Q-9')];
  const card = phaseCard(buildBoard({ sprint: {} as Sprint, issues: noPhase, events: [] }), 'Q-9');
  assert.equal(card.phase, null);
  assert.deepEqual(card.proposals!, []);
  assert.deepEqual(phaseCard(buildBoard({ sprint: {} as Sprint, issues: [task('Q-8')], events: [] }), 'Q-8').proposals!, []);
});

// Implement flow (docs/superpowers/specs/2026-12-01-implement-flow-transitions-design.md): the started action sets the phase,
// the parent task takes part, and Design -> Done waits for the design review (designReady).
const ev = (task: string, ts: string, event: string, extra: Partial<BoardEvent> = {}): BoardEvent => ({ task, ts, event, ...extra });
const stopAt = (task: string, ts: string, step: string) => ev(task, ts, 'stop', { status: { status: 'needs-human', step } });
const flowIssues = (analyze: StatusCategory, design: StatusCategory, implement: StatusCategory, selftest: StatusCategory, parent: StatusCategory = 'indeterminate'): RawIssue[] => [
  task('F-1', parent),
  sub('F-2', 'Analyze f', analyze, 'F-1'),
  sub('F-3', 'Design f', design, 'F-1'),
  sub('F-4', 'Implement f', implement, 'F-1'),
  sub('F-5', 'Self test f', selftest, 'F-1'),
];
const flowCard = (events: BoardEvent[], issues: RawIssue[], key = 'F-1') => phaseCard(buildBoard({ sprint: {} as Sprint, issues, events }), key);

test('flow: run-start analyze with analyze new and parent new -> analyze in progress and parent In Progress', () => {
  const issues = [task('F-1', 'new'), sub('F-2', 'Analyze f', 'new', 'F-1'), sub('F-3', 'Design f', 'new', 'F-1')];
  const card = flowCard([ev('F-1', '2026-11-30T10:00:00Z', 'run-start', { action: 'analyze' })], issues);
  assert.equal(card.phase, 'analyze');
  assert.deepEqual(card.proposals!, [
    { issue: 'F-2', label: 'Analyze', to: 'indeterminate' },
    { issue: 'F-1', label: 'Task (cha)', to: 'indeterminate' },
  ]);
});

test('flow: a stale P2 status does not beat a newer run-start options (phase design)', () => {
  const events = [stopAt('F-1', '2026-11-30T10:00:00Z', 'P2'), ev('F-1', '2026-11-30T11:00:00Z', 'run-start', { action: 'options' })];
  const card = flowCard(events, flowIssues('done', 'new', 'new', 'new'));
  assert.equal(card.phase, 'design');
  assert.deepEqual(card.proposals!, [{ issue: 'F-3', label: 'Design', to: 'indeterminate' }], 'Analyze is already Done here, so only Design moves');
});

test('flow: run-end without status keeps the old step, but its stepAt is older than the run-start -> action wins', () => {
  const events = [
    stopAt('F-1', '2026-11-30T10:00:00Z', 'P2'),
    ev('F-1', '2026-11-30T11:00:00Z', 'run-start', { action: 'options' }),
    ev('F-1', '2026-11-30T11:05:00Z', 'run-end', { action: 'options', exitCode: 0 }),
  ];
  const card = flowCard(events, flowIssues('indeterminate', 'new', 'new', 'new'));
  assert.equal(card.step, 'P2', 'the old step is still shown');
  assert.equal(card.phase, 'design', 'but the newer run-start picks the phase');
});

test('flow: a status newer than the last run-start wins over its action', () => {
  const events = [ev('F-1', '2026-11-30T10:00:00Z', 'run-start', { action: 'options' }), stopAt('F-1', '2026-11-30T11:00:00Z', 'P7')];
  const card = flowCard(events, flowIssues('done', 'done', 'indeterminate', 'new'));
  assert.equal(card.phase, 'implement');
});

test('flow: plan while Design is In Progress accepts the design: Design -> Done, Implement In Progress', () => {
  const events = [ev('F-1', '2026-11-30T10:00:00Z', 'run-start', { action: 'plan' })];
  const card = flowCard(events, flowIssues('done', 'indeterminate', 'new', 'new'));
  assert.equal(card.phase, 'implement');
  assert.deepEqual(card.proposals!, [
    { issue: 'F-3', label: 'Design', to: 'done' },
    { issue: 'F-4', label: 'Implement', to: 'indeterminate' },
  ]);
});

test('flow: plan (ranPlan) makes Design -> Done proposable', () => {
  const events = [ev('F-1', '2026-11-30T10:00:00Z', 'run-start', { action: 'plan' })];
  const card = flowCard(events, flowIssues('done', 'indeterminate', 'new', 'new'));
  assert.equal(card.phase, 'implement');
  assert.deepEqual(card.proposals!, [
    { issue: 'F-3', label: 'Design', to: 'done' },
    { issue: 'F-4', label: 'Implement', to: 'indeterminate' },
  ]);
});

test('flow: step P7 (after the design review) makes Design -> Done proposable', () => {
  const card = flowCard([stopAt('F-1', '2026-11-30T10:00:00Z', 'P7')], flowIssues('done', 'indeterminate', 'indeterminate', 'new'));
  assert.equal(card.phase, 'implement');
  assert.deepEqual(card.proposals!, [{ issue: 'F-3', label: 'Design', to: 'done' }]);
});

test('flow: run-start test-checklist -> Implement Done, Self test In Progress', () => {
  const card = flowCard([ev('F-1', '2026-11-30T10:00:00Z', 'run-start', { action: 'test-checklist' })],
    flowIssues('done', 'done', 'indeterminate', 'new'));
  assert.equal(card.phase, 'selftest');
  assert.deepEqual(card.proposals!, [
    { issue: 'F-4', label: 'Implement', to: 'done' },
    { issue: 'F-5', label: 'Self test', to: 'indeterminate' },
  ]);
});

test('flow: moved to the done column -> every open phase and the parent -> done', () => {
  const card = flowCard([ev('F-1', '2026-11-30T10:00:00Z', 'move', { column: 'done' })],
    flowIssues('done', 'indeterminate', 'new', 'indeterminate'));
  assert.equal(card.column, 'done');
  assert.deepEqual(card.proposals!, [
    { issue: 'F-3', label: 'Design', to: 'done' },
    { issue: 'F-4', label: 'Implement', to: 'done' },
    { issue: 'F-5', label: 'Self test', to: 'done' },
    { issue: 'F-1', label: 'Task (cha)', to: 'done' },
  ]);
});

test('flow: a parent already In Progress gets no parent item; a fully Done card proposes nothing', () => {
  const card = flowCard([ev('F-1', '2026-11-30T10:00:00Z', 'run-start', { action: 'plan' })], flowIssues('done', 'done', 'new', 'new'));
  assert.equal(card.proposals!.some((p) => p.label === 'Task (cha)'), false);
  const finished = [task('G-1', 'done'), sub('G-2', 'Analyze g', 'done', 'G-1'), sub('G-3', 'Implement g', 'done', 'G-1')];
  assert.deepEqual(buildBoard({ sprint: {} as Sprint, issues: finished, events: [] }).cards.find((c) => c.key === 'G-1')!.proposals!, []);
});

test('flow: a review card proposes its own Task Review parent (not a Task (cha)) when moved to done', () => {
  const issues: RawIssue[] = [{ key: 'R-1', summary: 'Review ABC-090 avatar', subtask: false, statusCategory: 'indeterminate' }, sub('R-8', 'Review Implement — R-1 x', 'indeterminate', 'R-1')];
  const card = buildBoard({ sprint: {} as Sprint, issues, events: [ev('R-8', '2026-11-30T10:00:00Z', 'move', { column: 'done' })] }).cards.find((c) => c.key === 'R-8')!;
  assert.equal(card.type, 'review');
  assert.deepEqual(card.proposals!, [
    { issue: 'R-8', label: 'Review Implement — R-1 x', to: 'done' },
    { issue: 'R-1', label: 'Task Review (cha)', to: 'done' },
  ]);
});

// Review flow (docs/superpowers/plans/2026-12-02-review-flow.md): review sub-tasks are cards from To Do on,
// with their own proposals; the Task Review parent is a container that only takes part in the status changes.
const reviewParent = (statusCategory: StatusCategory = 'new'): RawIssue => ({ key: 'RV-1', summary: 'Review ABC-090 avatar', subtask: false, statusCategory });
const reviewSub = (key: string, summary: string, statusCategory: StatusCategory, parentKey = 'RV-1'): RawIssue => sub(key, summary, statusCategory, parentKey);
const reviewCard = (issues: RawIssue[], events: BoardEvent[], key: string) => buildBoard({ sprint: {} as Sprint, issues, events }).cards.find((c) => c.key === key)!;

test('review: a To Do review sub-task is a card in the todo column, with reviewKind and parentKey; WIP does not count it', () => {
  const issues = [reviewParent(), reviewSub('RV-2', 'Review Design — ABC-095', 'new'), reviewSub('RV-3', 'Review Implement — ABC-090', 'new'), task('RV-9')];
  const b = buildBoard({ sprint: {} as Sprint, issues, events: [] });
  const design = b.cards.find((c) => c.key === 'RV-2')!;
  assert.deepEqual([design.type, design.column, design.reviewKind, design.parentKey], ['review', 'todo', 'design', 'RV-1']);
  assert.equal(b.cards.find((c) => c.key === 'RV-3')!.reviewKind, 'code', 'no "design" in the summary -> code');
  assert.equal(b.cards.find((c) => c.key === 'RV-9')!.reviewKind, null, 'task cards have no review kind');
  assert.equal(b.cards.find((c) => c.key === 'RV-9')!.parentKey, null);
  assert.equal(b.cards.some((c) => c.key === 'RV-1'), false, 'Task Review parent is a container');
  assert.equal(b.wip.reviews, 0, 'To Do reviews do not take a WIP slot');
});

test('review: moved out of To Do -> sub-task and Task Review parent In Progress', () => {
  const issues = [reviewParent(), reviewSub('RV-2', 'Review Design — ABC-095', 'new')];
  const card = reviewCard(issues, [ev('RV-2', '2026-12-02T10:00:00Z', 'move', { column: 'ai' })], 'RV-2');
  assert.deepEqual(card.proposals!, [
    { issue: 'RV-2', label: 'Review Design — ABC-095', to: 'indeterminate' },
    { issue: 'RV-1', label: 'Task Review (cha)', to: 'indeterminate' },
  ]);
});

test('review: parent already In Progress -> only the sub-task moves', () => {
  const issues = [reviewParent('indeterminate'), reviewSub('RV-2', 'Review Design — ABC-095', 'new')];
  const card = reviewCard(issues, [ev('RV-2', '2026-12-02T10:00:00Z', 'move', { column: 'ai' })], 'RV-2');
  assert.deepEqual(card.proposals!, [{ issue: 'RV-2', label: 'Review Design — ABC-095', to: 'indeterminate' }]);
});

test('review: To Do column proposes nothing', () => {
  const issues = [reviewParent(), reviewSub('RV-2', 'Review Design — ABC-095', 'new')];
  assert.deepEqual(reviewCard(issues, [], 'RV-2').proposals!, []);
});

test('review: done column -> sub-task Done; parent Done only when every other review sub-task is Done', () => {
  const open = [reviewParent('indeterminate'), reviewSub('RV-2', 'Review Design — ABC-095', 'indeterminate'), reviewSub('RV-3', 'Review Implement — ABC-090', 'new')];
  const done = [ev('RV-2', '2026-12-02T10:00:00Z', 'move', { column: 'done' })];
  assert.deepEqual(reviewCard(open, done, 'RV-2').proposals!, [{ issue: 'RV-2', label: 'Review Design — ABC-095', to: 'done' }],
    'RV-3 still open: the parent stays');
  const siblingDone = open.map((i) => (i.key === 'RV-3' ? { ...i, statusCategory: 'done' as const } : i));
  assert.deepEqual(reviewCard(siblingDone, done, 'RV-2').proposals!, [
    { issue: 'RV-2', label: 'Review Design — ABC-095', to: 'done' },
    { issue: 'RV-1', label: 'Task Review (cha)', to: 'done' },
  ]);
});

test('review: done column with the sub-task and parent already Done -> nothing; parent missing -> no parent item', () => {
  const finished = [reviewParent('done'), reviewSub('RV-2', 'Review Design — ABC-095', 'done')];
  assert.deepEqual(reviewCard(finished, [], 'RV-2').proposals!, []);
  const orphan = [reviewSub('RV-4', 'Review Design — ABC-096', 'indeterminate', 'NOPE-1')];
  const done = [ev('RV-4', '2026-12-02T10:00:00Z', 'move', { column: 'done' })];
  assert.deepEqual(reviewCard(orphan, done, 'RV-4').proposals!, [{ issue: 'RV-4', label: 'Review Design — ABC-096', to: 'done' }]);
});

test('review: implementKey comes from the Review parent links, never the sub-task links; a review without one warns', () => {
  const reviewContainer = (key: string, summary: string, links?: IssueLink[]): RawIssue =>
    ({ key, summary, subtask: false, statusCategory: 'new', ...(links ? { links } : {}) });
  const issues: RawIssue[] = [
    // Parent link resolves: non-Relates links, the parent key and the sub-task key are skipped; first Relates wins.
    reviewContainer('RV-1', 'Review ABC-090 avatar', [
      { type: 'Blocks', key: 'ABC-1' },
      { type: 'Relates', key: 'RV-1' },
      { type: 'Relates', key: 'RV-2' },
      { type: 'relates', key: 'ABC-095' },
      { type: 'Relates', key: 'ABC-096' },
    ]),
    reviewSub('RV-2', 'Review Design — design page', 'new'),
    // Parent without links: the sub-task's own Relates link is ignored.
    reviewContainer('RV-4', 'Review ABC-070 login'),
    { ...reviewSub('RV-5', 'Review Implement — ABC-070 login', 'new', 'RV-4'), links: [{ type: 'Relates', key: 'ABC-070' }] },
    // A non-Review parent's Relates link is ignored too.
    { key: 'RV-6', summary: 'Task Implement ABC-096', subtask: false, statusCategory: 'new', links: [{ type: 'Relates', key: 'ABC-096' }] },
    reviewSub('RV-7', 'Review Code — code', 'new', 'RV-6'),
    task('RV-9'),
  ];
  const warn = [{ id: 'no-implement-link', level: 'warn', text: 'Thiếu liên kết relates to tới task implement' }];
  assert.equal(implementKeyOf(issues[1]!, issues[0]), 'ABC-095', 'direct call: first Relates on the parent, case-insensitive');
  assert.equal(implementKeyOf(issues[1]!, undefined), null, 'no parent -> null');

  const b = buildBoard({ sprint: {} as Sprint, issues, events: [] });
  const linked = b.cards.find((c) => c.key === 'RV-2')!;
  assert.equal(linked.implementKey, 'ABC-095', 'skips own/sub-task keys and non-Relates link types');
  assert.deepEqual(linked.flags, []);
  const ownLink = b.cards.find((c) => c.key === 'RV-5')!;
  assert.equal(ownLink.implementKey, null, 'the sub-task own link is ignored when the parent has none');
  assert.deepEqual(ownLink.flags, warn);
  const nonReview = b.cards.find((c) => c.key === 'RV-7')!;
  assert.equal(nonReview.implementKey, null, 'a non-Review parent link is ignored');
  assert.deepEqual(nonReview.flags, warn);
  const plainTask = b.cards.find((c) => c.key === 'RV-9')!;
  assert.equal(plainTask.implementKey, null);
  assert.deepEqual(plainTask.flags, []);
});

test('review: implementKeyOf / buildBoard take the parent review regex from classify opts', () => {
  const parent: RawIssue = { key: 'CR-1', summary: 'CR ABC-090 avatar', subtask: false, statusCategory: 'new', links: [{ type: 'Relates', key: 'ABC-090' }] };
  const subIssue: RawIssue = { key: 'CR-2', summary: 'Review Implement — ABC-090', subtask: true, statusCategory: 'new', parentKey: 'CR-1' };
  assert.equal(implementKeyOf(subIssue, parent, { parentReviewRegex: /^CR/i }), 'ABC-090', 'custom parent rule resolves the key');
  assert.equal(implementKeyOf(subIssue, parent), null, 'default parent rule does not treat "CR ..." as a Review container');
  const custom = { reviewRegex: /\breview\b/i, parentReviewRegex: /^CR/i, excludeRegex: /fix/i };
  const card = buildBoard({ sprint: {} as Sprint, issues: [parent, subIssue], events: [], classifyOpts: custom }).cards.find((c) => c.key === 'CR-2')!;
  assert.equal(card.implementKey, 'ABC-090');
  assert.deepEqual(card.flags, []);
});

test('review: the mock sprint links each review to the task it reviews via its Review parent', () => {
  const b = board();
  assert.equal(b.cards.find((c) => c.key === 'ABC-111')!.implementKey, 'ABC-090');
  assert.equal(b.cards.find((c) => c.key === 'ABC-112')!.implementKey, 'ABC-095');
  assert.equal(b.cards.find((c) => c.key === 'ABC-118')!.implementKey, 'ABC-096');
  assert.deepEqual(b.cards.find((c) => c.key === 'ABC-111')!.flags, []);
  assert.equal(b.cards.some((c) => c.key === 'ABC-119' || c.key === 'ABC-120'), false, 'Review containers are not cards');
  assert.deepEqual(mock.related?.map((i) => [i.key, i.subtask, i.parentKey ?? null]), [
    ['ABC-090', false, null],
    ['ABC-091', true, 'ABC-090'],
    ['ABC-095', false, null],
    ['ABC-097', true, 'ABC-095'],
    ['ABC-096', false, null],
    ['ABC-098', true, 'ABC-096'],
  ]);
  assert.ok(mock.related!.filter((i) => i.subtask).every((i) => /^\*What needs to be done:\*[\s\S]+\*Why it must be done:\*[\s\S]+\*Analyze:\*/.test(String(i.description))), 'each Analyze sub-task has What/Why/Analyze');
  assert.equal(b.cards.some((c) => c.key.startsWith('ABC-09')), false, 'related context never becomes cards');
});

test('review: the card carries the first PR-shaped URL of its PR section; task cards have none', () => {
  const issues = [
    reviewParent(),
    { ...reviewSub('RV-2', 'Review Code — ABC-095', 'new'), description: '*What needs to be done:* W\n*PR:* see https://github.com/acme/app/pull/95 (or https://github.com/acme/app/pull/96)' },
    { ...reviewSub('RV-3', 'Review Code — ABC-096', 'new'), description: '*PR:* not a link' },
    task('RV-9'),
  ];
  const b = buildBoard({ sprint: {} as Sprint, issues, events: [] });
  assert.equal(b.cards.find((c) => c.key === 'RV-2')!.pr, 'https://github.com/acme/app/pull/95');
  assert.equal(b.cards.find((c) => c.key === 'RV-3')!.pr, null);
  assert.equal(b.cards.find((c) => c.key === 'RV-9')!.pr, null);

  const mock = board();
  assert.equal(mock.cards.find((c) => c.key === 'ABC-112')!.pr, 'https://github.com/acme/app/pull/95');
  assert.equal(mock.cards.find((c) => c.key === 'ABC-111')!.pr, null);
  assert.equal(mock.cards.find((c) => c.key === 'ABC-118')!.pr, null);
});

test('missing: due phase sub-tasks only; Design/Implement fall back to Analyze What/Why', () => {
  const analyzeDesc = '*What needs to be done:* W\n*Why it must be done:* Y\n*Analyze:* A\n*Related documents:*\n- BA: N/A\n- UI: N/A';
  const issues: RawIssue[] = [
    task('M-1'),
    sub('M-2', 'Analyze x', 'done', 'M-1', { description: analyzeDesc }),
    sub('M-3', 'Design x', 'indeterminate', 'M-1', { description: '*Related documents:*\n- Design: https://x/wiki/1' }),
    sub('M-4', 'Implement x', 'new', 'M-1', { description: '*PR:*' }),
    sub('M-5', 'Self test x', 'new', 'M-1', { description: '*What needs to be done:* W' }),
  ];
  const design = phaseCard(buildBoard({ sprint: {} as Sprint, issues, events: [] }), 'M-1');
  assert.deepEqual(design.missing!.map((m) => m.issue), ['M-2', 'M-3'], 'Implement and Self test are not due yet');
  assert.deepEqual(design.missing!.map((m) => m.items), [[], []], 'fallback fills Design What/Why; N/A fills BA/UI');

  const later = issues.map((i) => (i.key === 'M-3' ? { ...i, statusCategory: 'done' as const } : i.key === 'M-4' ? { ...i, statusCategory: 'indeterminate' as const } : i));
  const implement = phaseCard(buildBoard({ sprint: {} as Sprint, issues: later, events: [] }), 'M-1');
  assert.deepEqual(implement.missing!.map((m) => m.issue), ['M-2', 'M-3', 'M-4']);
  assert.deepEqual(implement.missing![2]!.items, [{ field: 'pr', level: 'warn', reason: 'Thiếu PR (link pull request)' }]);
});

test('missing: the mock sprint has a complete card, a warn card and a review blocked by a missing PR', () => {
  const b = board();
  const card = (key: string) => b.cards.find((c) => c.key === key)!;
  assert.deepEqual(card('ABC-101').missing!.map((m) => m.issue), ['ABC-106', 'ABC-108', 'ABC-109'], 'Self test is not due');
  assert.ok(card('ABC-101').missing!.every((m) => m.items.length === 0), 'ABC-101 is complete');
  assert.deepEqual(card('ABC-102').missing!.map((m) => m.issue), ['ABC-115', 'ABC-116']);
  assert.deepEqual(card('ABC-102').missing![1]!.items, [{ field: 'design', level: 'warn', reason: 'Thiếu Design (link Confluence)' }]);
  assert.deepEqual(card('ABC-112').missing![0]!.items, [], 'ABC-112 has its PR link');
  assert.deepEqual(card('ABC-118').missing, [{
    issue: 'ABC-118',
    label: 'Review Code — ABC-096 Giỏ hàng',
    url: 'https://example.atlassian.net/browse/ABC-118',
    items: [{ field: 'pr', level: 'block', reason: 'Thiếu PR (link pull request)' }],
  }]);

  const strictHost = buildBoard({ sprint: mock.sprint, issues: mock.issues, events: [], confluenceHost: () => false });
  assert.deepEqual(strictHost.cards.find((c) => c.key === 'ABC-111')!.missing![0]!.items, [
    { field: 'design', level: 'block', reason: 'Design không phải link Confluence đọc được' },
  ]);
});

test('confluenceUrls: Confluence URLs from a wiki string or ADF, deduped', () => {
  assert.deepEqual(confluenceUrls(null), []);
  assert.deepEqual(confluenceUrls('no links, https://figma.com/file/1'), []);
  assert.deepEqual(confluenceUrls('[spec|https://x.atlassian.net/wiki/spaces/S/pages/1/Spec].'), ['https://x.atlassian.net/wiki/spaces/S/pages/1/Spec']);
  const adf = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a https://x.atlassian.net/wiki/x/AbC and https://x.atlassian.net/wiki/x/AbC' }] }] };
  assert.deepEqual(confluenceUrls(adf), ['https://x.atlassian.net/wiki/x/AbC']);
  assert.deepEqual(confluenceUrls('see https://x.atlassian.net/wiki/spaces/S/pages/2/B'), ['https://x.atlassian.net/wiki/spaces/S/pages/2/B']);
});

test('staleOf: based-on first line vs the newest commit of each input (docs/09 §2.7)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-board-stale-'));
  ensureRepo(dir);
  fs.writeFileSync(path.join(dir, 'analysis.md'), 'analysis v1');
  const a1 = commitAll(dir, 'manual edits');
  fs.writeFileSync(path.join(dir, 'PLAN.md'), 'plan v1');
  const p1 = commitAll(dir, 'manual edits');
  fs.writeFileSync(path.join(dir, 'design.md'), `<!-- based-on: analysis.md@${a1}, PLAN.md@${p1} -->\n# design`);
  commitAll(dir, 'run 1 · design · needs-human');
  assert.equal(staleOf(dir, 'design.md', newestCommit), null, 'both inputs still at their recorded sha');

  fs.writeFileSync(path.join(dir, 'analysis.md'), 'analysis v2');
  commitAll(dir, 'manual edits');
  assert.equal(staleOf(dir, 'design.md', newestCommit), 'dựa trên analysis.md cũ');

  // No based-on line, a missing doc, or an input with no history: never a flag.
  fs.writeFileSync(path.join(dir, 'notes.md'), '# notes');
  commitAll(dir, 'manual edits');
  assert.equal(staleOf(dir, 'notes.md', newestCommit), null);
  assert.equal(staleOf(dir, 'missing.md', newestCommit), null);
  fs.writeFileSync(path.join(dir, 'other.md'), '<!-- based-on: gone.md@abc1234 -->\n');
  commitAll(dir, 'manual edits');
  assert.equal(staleOf(dir, 'other.md', newestCommit), null);
  assert.equal(staleOf(dir, '../secret.md', newestCommit), null, 'no path traversal');
});

test('staleOf: a doc longer than the head bound still gets its based-on flag', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-board-long-'));
  ensureRepo(dir);
  fs.writeFileSync(path.join(dir, 'analysis.md'), 'analysis v1');
  const a1 = commitAll(dir, 'manual edits');
  fs.writeFileSync(path.join(dir, 'design.md'), `<!-- based-on: analysis.md@${a1} -->\n# design\n${'x'.repeat(5 * 1024 * 1024)}`);
  commitAll(dir, 'run 1 · design · needs-human');
  fs.writeFileSync(path.join(dir, 'analysis.md'), 'analysis v2');
  commitAll(dir, 'manual edits');
  assert.equal(staleOf(dir, 'design.md', newestCommit), 'dựa trên analysis.md cũ');
});
