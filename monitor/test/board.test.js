'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const { classify, buildBoard, canMove, taskKeyFromBranch } = require('../lib/board');

const mock = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'mock', 'sprint.json'), 'utf8'));
const board = (events = [], issues = mock.issues) => buildBoard({ sprint: mock.sprint, issues, events });
const col = (b, key) => b.cards.find((c) => c.key === key)?.column;

test('classify: only parent tasks and in-progress review sub-tasks become cards', () => {
  const byKey = Object.fromEntries(mock.issues.map((i) => [i.key, classify(i)]));
  assert.equal(byKey['ABC-101'], 'task');
  assert.equal(byKey['ABC-106'], null, 'Analyze sub-task hidden');
  assert.equal(byKey['ABC-107'], null, 'Fix Review sub-task is author work, hidden');
  assert.equal(byKey['ABC-110'], null, 'Task Review parent is a container');
  assert.equal(byKey['ABC-111'], 'review', 'review sub-task in progress');
  assert.equal(byKey['ABC-112'], null, 'review sub-task still To Do stays hidden');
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
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-102', event: 'Stop', status: { status: 'needs-human', step: 'P5', next: 'Review PLAN.md' } },
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-103', event: 'Stop', status: { status: 'blocked', note: 'BE API not ready' } },
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-105', event: 'Stop', status: { status: 'waiting-others', next: 'Wait for PR review' } },
  ]);
  const c = Object.fromEntries(b.cards.map((x) => [x.key, x]));
  assert.equal(c['ABC-101'].urgent, true);
  assert.equal(c['ABC-102'].step, 'P5');
  assert.equal(c['ABC-103'].blocked, true);
  assert.equal(c['ABC-105'].column, 'others');
});

test('idle notification after Stop keeps the skill step; permission notification still wins', () => {
  const stop = { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'Stop', status: { status: 'needs-human', step: 'P10', next: 'Run checklist' } };
  const idle = { ts: '2026-11-29T10:01:00Z', task: 'ABC-101', event: 'Notification', message: 'Claude is waiting for your input' };
  const perm = { ts: '2026-11-29T10:02:00Z', task: 'ABC-101', event: 'Notification', message: 'Claude needs your permission to use Bash' };
  let c = board([stop, idle]).cards.find((x) => x.key === 'ABC-101');
  assert.equal(c.step, 'P10');
  c = board([stop, idle, perm]).cards.find((x) => x.key === 'ABC-101');
  assert.equal(c.urgent, true);
});

test('invalid step text from an agent is dropped', () => {
  const b = board([{ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'Stop', status: { status: 'needs-human', step: 'P5 / P7', next: 'Read plan' } }]);
  const c = b.cards.find((x) => x.key === 'ABC-101');
  assert.equal(c.step, null);
  assert.equal(c.reason, 'Read plan');
});

test('stale skill status from an earlier run is ignored', () => {
  const b = board([
    { ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'UserPromptSubmit' },
    { ts: '2026-11-29T10:05:00Z', task: 'ABC-101', event: 'Stop', statusMtime: '2026-11-29T09:00:00Z', status: { status: 'needs-human', step: 'P5' } },
  ]);
  const c = b.cards.find((x) => x.key === 'ABC-101');
  assert.equal(c.column, 'you');
  assert.equal(c.step, null);
  assert.equal(c.reason, 'AI đã dừng');
});

test('local events promote a Jira To Do task (Jira lags behind)', () => {
  const b = board([{ ts: '2026-11-29T10:00:00Z', task: 'ABC-102', event: 'move', column: 'doing' }]);
  assert.equal(col(b, 'ABC-102'), 'doing');
});

test('WIP: 3rd card is blocked, moves inside the WIP area are fine', () => {
  const b = board();
  assert.equal(canMove(b, 'ABC-102', 'doing').ok, false);
  assert.equal(canMove(b, 'ABC-101', 'you').ok, true);
  assert.equal(canMove(b, 'ABC-102', 'others').ok, true);
});

test('WIP: at most one review even when a slot is free', () => {
  const issues = mock.issues.map((i) => (i.key === 'ABC-101' ? { ...i, statusCategory: 'new' } : i));
  const extraReview = { key: 'ABC-120', summary: 'Review Implement — ABC-099', subtask: true, statusCategory: 'indeterminate' };
  const b = board([{ ts: '2026-11-29T10:00:00Z', task: 'ABC-120', event: 'move', column: 'others' }], [...issues, extraReview]);
  assert.equal(b.wip.slots, 1);
  const r = canMove(b, 'ABC-120', 'doing');
  assert.equal(r.ok, false);
  assert.match(r.reason, /review/i);
  assert.equal(canMove(b, 'ABC-102', 'doing').ok, true);
});

test('"Chờ bạn" priority: blocked > fix review > approvals > rest', () => {
  const b = board([
    { ts: '2026-11-29T09:00:00Z', task: 'ABC-102', event: 'Stop' },
    { ts: '2026-11-29T09:10:00Z', task: 'ABC-103', event: 'Stop', status: { status: 'needs-human', step: 'P5' } },
    { ts: '2026-11-29T09:20:00Z', task: 'ABC-105', event: 'Stop', status: { status: 'needs-human', step: 'P11' } },
    { ts: '2026-11-29T09:30:00Z', task: 'ABC-101', event: 'Stop', status: { status: 'blocked' } },
  ]);
  assert.deepEqual(b.cards.filter((c) => c.column === 'you').map((c) => c.key), ['ABC-101', 'ABC-105', 'ABC-103', 'ABC-102']);
});

test('task key from branch name', () => {
  assert.equal(taskKeyFromBranch('feature/ABC-123-login'), 'ABC-123');
  assert.equal(taskKeyFromBranch('fix/abc-9'), 'ABC-9');
  assert.equal(taskKeyFromBranch('main'), null);
});
