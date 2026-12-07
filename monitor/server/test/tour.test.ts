import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTour, patchHunks } from '../src/board/tour.ts';

const PATCH = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,2 +10,2 @@',
  '-old',
  '+new',
  '@@ -20 +30 @@',
  '-x',
  '+y',
  'diff --git a/src/b.ts b/src/b.ts',
  '--- a/src/b.ts',
  '+++ b/src/b.ts',
  '@@ -1 +5,3 @@',
  '+z',
  '',
].join('\n');

const tourOf = (value: unknown) => JSON.stringify(value);

test('tour: bad JSON, a non-object, or no groups array is not a tour', () => {
  assert.equal(parseTour('{not json', null), null);
  assert.equal(parseTour('[]', null), null);
  assert.equal(parseTour('null', null), null);
  assert.equal(parseTour(tourOf({ purpose: 'x' }), null), null);
});

test('tour: missing fields get defaults; a bad label is yellow; a group needs a title', () => {
  const tour = parseTour(tourOf({
    groups: [
      { title: 'Logic', hunks: [{ file: 'src/a.ts', newStart: 10, label: 'purple' }, { file: 'src/a.ts', newStart: 0 }] },
      { id: 'g9', hunks: [] },
    ],
  }), null);
  assert.ok(tour);
  assert.equal(tour.purpose, '');
  assert.equal(tour.groups.length, 1, 'the untitled group is dropped');
  const [group] = tour.groups;
  assert.equal(group!.id, 'g1');
  assert.equal(group!.order, 0, 'no order: the group index');
  assert.equal(group!.mermaid, null);
  assert.deepEqual(group!.hunks, [{ file: 'src/a.ts', newStart: 10, label: 'yellow', reason: '' }], 'newStart 0 is not a line');
});

test('tour: groups are sorted by order and strings are trimmed to 4000 chars', () => {
  const tour = parseTour(tourOf({
    purpose: '  why  ',
    groups: [
      { id: 'late', title: 'B', order: 2 },
      { id: 'early', title: 'A', order: 1, why: 'x'.repeat(5000) },
    ],
  }), null);
  assert.ok(tour);
  assert.equal(tour.purpose, 'why');
  assert.deepEqual(tour.groups.map((g) => g.id), ['early', 'late']);
  assert.equal(tour.groups[0]!.why.length, 4000);
});

test('tour: at most 50 groups and 500 hunks in total', () => {
  const hunk = { file: 'f.ts', newStart: 1, label: 'green' };
  const groups = Array.from({ length: 60 }, (_, i) => ({ title: `G${i}`, hunks: Array.from({ length: 20 }, () => hunk) }));
  const tour = parseTour(tourOf({ groups }), null);
  assert.ok(tour);
  assert.equal(tour.groups.length, 50);
  assert.equal(tour.groups.reduce((n, g) => n + g.hunks.length, 0), 500);
});

test('tour: hunks of the patch no group lists go to one red group', () => {
  const tour = parseTour(tourOf({
    groups: [{ id: 'g1', title: 'Logic', order: 1, hunks: [{ file: 'src/a.ts', newStart: 10, label: 'green', reason: 'rename' }] }],
  }), PATCH);
  assert.ok(tour);
  assert.equal(tour.groups.length, 2);
  assert.deepEqual(tour.groups[0]!.hunks, [{ file: 'src/a.ts', newStart: 10, label: 'green', reason: 'rename' }]);
  const unassigned = tour.groups[1]!;
  assert.equal(unassigned.id, 'unassigned');
  assert.equal(unassigned.title, 'Chưa xếp nhóm');
  assert.deepEqual(unassigned.hunks, [
    { file: 'src/a.ts', newStart: 30, label: 'red', reason: 'AI did not place this hunk' },
    { file: 'src/b.ts', newStart: 5, label: 'red', reason: 'AI did not place this hunk' },
  ]);
});

test('tour: no unassigned group when every hunk is placed', () => {
  const tour = parseTour(tourOf({
    groups: [{ title: 'All', hunks: [{ file: 'src/a.ts', newStart: 10 }, { file: 'src/a.ts', newStart: 30 }, { file: 'src/b.ts', newStart: 5 }] }],
  }), PATCH);
  assert.ok(tour);
  assert.deepEqual(tour.groups.map((g) => g.id), ['g1']);
});

test('patchHunks: the new-file start of each hunk, by file', () => {
  assert.deepEqual(patchHunks(PATCH), [
    { file: 'src/a.ts', newStart: 10 },
    { file: 'src/a.ts', newStart: 30 },
    { file: 'src/b.ts', newStart: 5 },
  ]);
});
