import test from 'node:test';
import assert from 'node:assert/strict';
import { coverageOf, type TourState, type Verify } from '../src/board/coverage.ts';
import type { Tour } from '../src/board/tour.ts';

const HEAD = 'a'.repeat(40);
const tour: Tour = {
  purpose: '',
  groups: [{ id: 'g1', title: 'Logic', order: 1, why: '', mermaid: null, hunks: [
    { file: 'a.ts', newStart: 1, label: 'red', reason: 'state' },
    { file: 'a.ts', newStart: 9, label: 'green', reason: 'rename' },
    { file: 'b.ts', newStart: 3, label: 'green', reason: '' },
    { file: 'c.ts', newStart: 5, label: 'yellow', reason: 'style' },
    { file: 'c.ts', newStart: 7, label: 'yellow', reason: 'style' },
  ] }],
};
const none: TourState = { understood: [], raised: [], coverage: {} };
const passing: Verify = { ok: true, code: 0, command: 'npm run verify', head: HEAD, at: '2026-12-07T00:00:00Z', tail: '' };

test('coverage: no marks and no verify leave every hunk open', () => {
  const c = coverageOf(tour, none, null, HEAD);
  assert.equal(c.hunks, 5);
  assert.equal(c.open, 5);
  assert.equal(c.complete, false);
  assert.equal(c.line, '5 hunk · 🔴 0/1 · 🟢 0 (verify pass) · 🟡 2 chưa xử lý');
});

test('coverage: a passing verify on the reviewed head verifies only green hunks with a reason', () => {
  const state: TourState = {
    understood: [], raised: [],
    coverage: {
      'a.ts:1': { state: 'human', at: 't' },
      'c.ts:5': { state: 'human', at: 't' },
      'c.ts:7': { state: 'accepted', at: 't' },
    },
  };
  const c = coverageOf(tour, state, passing, HEAD);
  assert.deepEqual(c.red, { total: 1, done: 1 });
  assert.deepEqual(c.green, { total: 2, verified: 1 });
  assert.equal(c.accepted, 1);
  assert.equal(c.open, 1, 'the green hunk with no reason stays open');
  assert.equal(c.line, '5 hunk · 🔴 1/1 · 🟢 1 (verify pass) · 🟡 0 chưa xử lý');
});

test('coverage: a verify on an older head, or a failed verify, verifies no green hunk', () => {
  assert.equal(coverageOf(tour, none, { ...passing, head: 'b'.repeat(40) }, HEAD).green.verified, 0);
  assert.equal(coverageOf(tour, none, { ...passing, ok: false, code: 1 }, HEAD).green.verified, 0);
  assert.equal(coverageOf(tour, none, passing, null).green.verified, 0);
});

test('coverage: a raised hunk counts as red, and a fully handled tour is complete', () => {
  const small: Tour = { purpose: '', groups: [{ id: 'g1', title: 'T', order: 1, why: '', mermaid: null, hunks: [
    { file: 'c.ts', newStart: 5, label: 'yellow', reason: 'style' },
  ] }] };
  const raised = coverageOf(small, { ...none, raised: ['c.ts:5'] }, null, HEAD);
  assert.deepEqual(raised.red, { total: 1, done: 0 });
  assert.equal(raised.complete, false);
  const marked = coverageOf(small, { ...none, raised: ['c.ts:5'], coverage: { 'c.ts:5': { state: 'human', at: 't' } } }, null, HEAD);
  assert.equal(marked.complete, true);
  assert.equal(marked.open, 0);
});
