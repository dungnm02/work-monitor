import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProgress } from '../src/runner/progress.ts';
import { failureOf } from '../src/runner/failure.ts';

test('progress: bad and partial lines are skipped; values are clamped; steps are ordered', () => {
  const seen = new Map<number, string>();
  const text = [
    'not json',
    '{"step":2,"of":4,"label":"  Bước hai  "}',
    '{"step":1,"of":4}',
    '{"step":0,"of":4,"label":"x"}',
    '{"step":5,"of":4,"label":"x"}',
    '{"step":1.5,"of":4,"label":"x"}',
    '{"step":"3","of":4,"label":"x"}',
    '{"step":3,"of":4,"label":42}',
    '{"step":3,"of":4,"label":"' + 'x'.repeat(200) + '"}',
  ].join('\n');
  const steps = parseProgress(text, seen, '2026-12-06T10:00:00.000Z');
  assert.deepEqual(steps.map((s) => [s.step, s.of]), [[2, 4], [3, 4]]);
  assert.equal(steps[0]?.label, 'Bước hai');
  assert.equal(steps[1]?.label.length, 80);
  assert.equal(steps[1]?.at, '2026-12-06T10:00:00.000Z');
});

test('progress: the newest line per step wins, the first-seen time survives a re-read', () => {
  const seen = new Map<number, string>();
  const first = parseProgress('{"step":1,"of":3,"label":"one"}\n{"step":2,"of":3,"label":"two"}\n', seen, '2026-12-06T10:00:00.000Z');
  const second = parseProgress('{"step":1,"of":3,"label":"one"}\n{"step":2,"of":5,"label":"two v2"}\n{"step":2,"of":5,"label":"two v3"}\n', seen, '2026-12-06T10:00:05.000Z');
  assert.deepEqual(first.map((s) => s.at), ['2026-12-06T10:00:00.000Z', '2026-12-06T10:00:00.000Z']);
  assert.deepEqual(second.map((s) => [s.step, s.of, s.label, s.at]), [
    [1, 3, 'one', '2026-12-06T10:00:00.000Z'],
    [2, 5, 'two v3', '2026-12-06T10:00:00.000Z'],
  ]);
});

test('failureOf: success and cancel are not failures; timeout, limit, error and exit code each name the reason', () => {
  const base = { exitCode: 0, harness: 'claude', timeoutMin: 60 };
  assert.equal(failureOf('', base), null);
  assert.equal(failureOf('', { ...base, exitCode: 1, canceled: true }), null);
  assert.deepEqual(failureOf('', { ...base, exitCode: null, timedOut: true }), { reason: 'Quá 60 phút, đã dừng', hint: null });
  assert.deepEqual(failureOf('', { ...base, exitCode: 1, limit: { resets: '2:30am' } }), { reason: 'Hết quota harness — reset 2:30am', hint: null });
  assert.deepEqual(failureOf('', { ...base, exitCode: 1, limit: { resets: null } }), { reason: 'Hết quota harness', hint: null });
  assert.equal(failureOf('', { ...base, exitCode: -1, error: 'spawn failed' })?.reason, 'spawn failed');
  assert.equal(failureOf('', { ...base, exitCode: 3 })?.reason, 'Agent thoát với mã 3');
});

test('failureOf: the last agent line is the reason, runner comments and the command line are skipped', () => {
  const tail = 'line one\n[runner] exit 1\n# history: nope\n$ claude -p\nlast words\n\n';
  assert.equal(failureOf(tail, { exitCode: 1, harness: 'claude', timeoutMin: 60 })?.reason, 'last words');
  const onlyComments = '[runner] exit 1\n# board: x\n$ cmd\n';
  assert.equal(failureOf(onlyComments, { exitCode: 2, harness: 'claude', timeoutMin: 60 })?.reason, 'Agent thoát với mã 2');
});

test('failureOf: hints by first matching regex, empty when none match', () => {
  const fail = (tail: string, harness = 'gemini'): ReturnType<typeof failureOf> => failureOf(tail, { exitCode: 1, harness, timeoutMin: 60 });
  assert.equal(fail('Error: not logged in')?.hint, 'Đăng nhập lại CLI gemini rồi chạy lại');
  assert.equal(fail('HTTP 401 Unauthorized')?.hint, 'Đăng nhập lại CLI gemini rồi chạy lại');
  assert.equal(fail('spawn ENOENT')?.hint, 'Chưa cài CLI gemini hoặc không có trong PATH');
  assert.equal(fail('permission denied by policy')?.hint, 'Bị chặn quyền — xem deny rules của gemini');
  assert.equal(fail('boom')?.hint, null);
  assert.equal(fail('ENOENT and not logged in', 'claude')?.hint, 'Đăng nhập lại CLI claude rồi chạy lại', 'auth wins over missing CLI');
});

test('failureOf: the reason stays one line of at most 160 chars', () => {
  const long = `first\n${'word '.repeat(100)}`;
  const reason = failureOf('', { exitCode: 1, harness: 'claude', timeoutMin: 60, error: long })?.reason ?? '';
  assert.doesNotMatch(reason, /\n/);
  assert.ok(reason.length <= 160);
});
