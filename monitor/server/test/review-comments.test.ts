import test from 'node:test';
import assert from 'node:assert/strict';
import { blindCounts, buildReviewPayload, commentableLines, compareFindings, MAX_REVIEW_COMMENTS, parseSuggestedComments, type SuggestedComment } from '../src/board/review-comments.ts';

test('parser: bad entries are dropped, APPROVE becomes COMMENT, ids and severities default', () => {
  const text = JSON.stringify({
    event: 'APPROVE',
    summary: '  ok  ',
    comments: [
      { path: 'src/a.ts', line: 12, body: 'Null check', severity: 'Blocker', suggestion: 'if (x) return' },
      { path: '/etc/passwd', line: 1, body: 'absolute path' },
      { path: 'src/../x.ts', line: 1, body: 'parent segment' },
      { path: 'src/b.ts', line: 0, body: 'line below 1' },
      { path: 'src/b.ts', line: 1.5, body: 'not an integer' },
      { path: 'src/b.ts', line: 3, body: '   ' },
      { id: 'same', path: 'src/c.ts', line: 2, body: 'two', severity: 'Urgent' },
      { id: 'same', path: 'src/c.ts', line: 4, body: 'three', severity: 'Nit' },
      'not an object',
    ],
  });
  const review = parseSuggestedComments(text);
  assert.ok(review);
  assert.equal(review.event, 'COMMENT');
  assert.equal(review.summary, 'ok');
  assert.deepEqual(
    review.comments.map((c) => [c.id, c.path, c.line, c.severity]),
    [['c1', 'src/a.ts', 12, 'Blocker'], ['same', 'src/c.ts', 2, 'Minor'], ['same-2', 'src/c.ts', 4, 'Nit']],
  );
  assert.equal(review.comments[0]?.suggestion, 'if (x) return');
  assert.equal(review.comments[1]?.suggestion, undefined);
});

test('parser: REQUEST_CHANGES is kept, text that is not a JSON object is null, the comment list is capped', () => {
  assert.equal(parseSuggestedComments('{"event":"REQUEST_CHANGES"}')?.event, 'REQUEST_CHANGES');
  assert.equal(parseSuggestedComments('{}')?.event, 'COMMENT');
  for (const text of ['[1]', '"x"', 'not json', '']) assert.equal(parseSuggestedComments(text), null, text);
  const many = Array.from({ length: MAX_REVIEW_COMMENTS + 5 }, (_, i) => ({ path: 'a.ts', line: i + 1, body: 'x' }));
  assert.equal(parseSuggestedComments(JSON.stringify({ comments: many }))?.comments.length, MAX_REVIEW_COMMENTS);
});

// Two hunks in a.ts (one edit, one added line) and a deleted gone.ts.
const PATCH = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,4 +1,4 @@',
  ' line1',
  '-old2',
  '+new2',
  ' line3',
  ' line4',
  '@@ -10,2 +10,3 @@',
  ' ten',
  '+added eleven',
  ' twelve',
  'diff --git a/gone.ts b/gone.ts',
  '--- a/gone.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-x',
  '-y',
  '',
].join('\n');

test('commentableLines: context and added lines of each hunk, deleted lines do not count, deleted files are absent', () => {
  const lines = commentableLines(PATCH);
  assert.deepEqual([...lines.keys()], ['src/a.ts']);
  assert.deepEqual([...(lines.get('src/a.ts') ?? [])].sort((x, y) => x - y), [1, 2, 3, 4, 10, 11, 12]);
});

test('commentableLines: a body line that starts with "++" stays an added line, and "\\ No newline" is ignored', () => {
  const patch = '--- a/x.ts\n+++ b/x.ts\n@@ -1 +1,2 @@\n-a\n\\ No newline at end of file\n+b\n+++c\n\\ No newline at end of file\n';
  assert.deepEqual([...(commentableLines(patch).get('x.ts') ?? [])], [1, 2]);
});

test('buildReviewPayload: lines outside the diff move into the body, the credit line closes it', () => {
  const comments = [
    { path: 'src/a.ts', line: 2, body: 'Use const' },
    { path: 'src/a.ts', line: 5, body: 'Outside' },
    { path: 'gone.ts', line: 1, body: 'Deleted file' },
    { path: 'src/a.ts', line: 11, body: 'Inline eleven' },
  ];
  const payload = buildReviewPayload({ event: 'REQUEST_CHANGES', summary: 'Two issues.', comments, patch: PATCH, harness: 'claude' });
  assert.equal(payload.event, 'REQUEST_CHANGES');
  assert.deepEqual(payload.comments, [
    { path: 'src/a.ts', line: 2, body: 'Use const' },
    { path: 'src/a.ts', line: 11, body: 'Inline eleven' },
  ]);
  assert.equal(payload.moved, 2);
  assert.equal(payload.body, [
    'Two issues.',
    '**Comments outside the diff**\n- `src/a.ts:5` — Outside\n- `gone.ts:1` — Deleted file',
    '_Drafted with AI (claude), reviewed and edited by the reviewer before posting._',
  ].join('\n\n'));
});

test('buildReviewPayload: APPROVE is refused', () => {
  assert.throws(() => buildReviewPayload({ event: 'APPROVE', summary: '', comments: [], patch: PATCH, harness: 'claude' }), /Sự kiện review không được phép/);
});

test('compareFindings: a suggestion pairs with the viewer\'s comment on the same file within 3 lines, each comment once', () => {
  const suggested: SuggestedComment[] = [
    { id: 'c1', path: 'src/a.js', line: 10, body: 'a', severity: 'Major' },
    { id: 'c2', path: 'src/a.js', line: 30, body: 'b', severity: 'Minor' },
    { id: 'c3', path: 'src/b.js', line: 5, body: 'c', severity: 'Nit' },
  ];
  const pr = [
    { author: 'dung', path: 'src/a.js', line: 12, body: 'mine', createdAt: '2026-12-07T10:00:00Z' },
    { author: 'dung', path: 'src/a.js', line: 11, body: 'twice', createdAt: '2026-12-07T10:01:00Z' },
    { author: 'dung', path: 'src/b.js', line: 5, body: 'same line', createdAt: '2026-12-07T10:02:00Z' },
    { author: 'dung', path: 'src/c.js', line: 7, body: 'only me', createdAt: '2026-12-07T10:03:00Z' },
  ];
  assert.deepEqual(compareFindings(suggested, pr, 'dung', null), {
    both: [
      { id: 'c1', human: { path: 'src/a.js', line: 12, body: 'mine' } },
      { id: 'c3', human: { path: 'src/b.js', line: 5, body: 'same line' } },
    ],
    aiOnly: ['c2'],
    humanOnly: [
      { path: 'src/a.js', line: 11, body: 'twice' },
      { path: 'src/c.js', line: 7, body: 'only me' },
    ],
  });
});

test('compareFindings: other authors, general comments and comments before the reviewed run do not count', () => {
  const suggested: SuggestedComment[] = [{ id: 'c1', path: 'src/a.js', line: 10, body: 'a', severity: 'Major' }];
  const pr = [
    { author: 'alice', path: 'src/a.js', line: 10, body: 'not me', createdAt: '2026-12-07T10:00:00Z' },
    { author: 'dung', path: null, line: null, body: 'overall', createdAt: '2026-12-07T10:00:00Z' },
    { author: 'dung', path: 'src/a.js', line: 10, body: 'before the run', createdAt: '2026-12-06T09:00:00Z' },
  ];
  assert.deepEqual(compareFindings(suggested, pr, 'dung', '2026-12-07T09:00:00Z'), { both: [], aiOnly: ['c1'], humanOnly: [] });
  assert.deepEqual(compareFindings(suggested, pr, 'dung', null).both.map((b) => b.human.body), ['before the run'], 'null sinceIso counts every comment');
});

test('blindCounts: reveals that did not skip are blind, every reveal is total; other events are ignored', () => {
  const events = [
    { event: 'blind-review', skipped: false },
    { event: 'blind-review', skipped: true },
    { event: 'blind-review' },
    { event: 'transition' },
  ];
  assert.deepEqual(blindCounts(events), { blind: 2, total: 3 });
  assert.deepEqual(blindCounts([]), { blind: 0, total: 0 });
});
