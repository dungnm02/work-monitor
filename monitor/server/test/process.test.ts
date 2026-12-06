import test from 'node:test';
import assert from 'node:assert/strict';
import { runProcess } from '../src/services/process.ts';

// A Node child: no shell quoting, no .cmd shim, same on every platform.
const node = (src: string) => ({ cmd: process.execPath, args: ['-e', src] });

test('runProcess: sends input to stdin and collects stdout', async () => {
  const r = await runProcess(node('process.stdin.pipe(process.stdout)'), { input: 'xin chào', timeoutMs: 10000 });
  assert.equal(r.stdout, 'xin chào');
  assert.equal(r.code, 0);
  assert.equal(r.timedOut, false);
});

test('runProcess: a non-zero exit resolves with the code and stderr', async () => {
  const r = await runProcess(node("process.stderr.write('boom'); process.exit(3)"), { timeoutMs: 10000 });
  assert.equal(r.code, 3);
  assert.equal(r.stderr, 'boom');
  assert.equal(r.timedOut, false);
});

test('runProcess: a timeout kills the child and reports timedOut', async () => {
  const started = Date.now();
  const r = await runProcess(node('setInterval(() => {}, 1000)'), { timeoutMs: 300 });
  assert.equal(r.timedOut, true);
  assert.equal(r.code, null);
  assert.ok(Date.now() - started < 5000, 'timeout returned without waiting for the child');
});
