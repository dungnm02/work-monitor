import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scriptAdapter } from '../src/jira/script.ts';
import { adapterFromEnv } from '../src/jira/index.ts';

// Fixture: writes a Node script to a temp dir and returns a shell command that runs it.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-script-test-'));
let seq = 0;
function script(body: string) {
  const file = path.join(dir, `fixture-${seq++}.js`);
  fs.writeFileSync(file, body);
  return `node "${file}"`;
}
// Fixture that saves its stdin to a file and returns the file path plus the command.
function recorder() {
  const out = path.join(dir, `stdin-${seq++}.json`);
  const cmd = script(`require('fs').writeFileSync(${JSON.stringify(out)}, require('fs').readFileSync(0, 'utf8'));`);
  return { cmd, read: () => JSON.parse(fs.readFileSync(out, 'utf8')) };
}

test('getSprint: parses stdout and normalises issues', async () => {
  const cmd = script(`process.stdout.write(JSON.stringify({ sprint: { name: 'S1', start: null, end: null }, issues: [{ key: 'A-1', oe: 'x' }, { summary: 'no key' }] }));`);
  const r = await scriptAdapter({ sprint: cmd }).getSprint();
  assert.equal(r.sprint!.name, 'S1');
  assert.equal(r.issues.length, 1);
  assert.equal(r.issues[0]!.oe, null);
});

test('getSprint: links pass through; bad entries and a wrong type are dropped', async () => {
  const cmd = script(`process.stdout.write(JSON.stringify({ sprint: null, issues: [
    { key: 'A-1', links: [{ type: 'Relates', key: 'A-2' }, { type: 5, key: 'A-3' }, null] },
    { key: 'A-4', links: 'nope' },
    { key: 'A-5' }
  ] }));`);
  const r = await scriptAdapter({ sprint: cmd }).getSprint();
  assert.deepEqual(r.issues.map((i) => i.links), [[{ type: 'Relates', key: 'A-2' }], [], undefined]);
});

test('getSprint: related passes through and is normalised; bad entries dropped', async () => {
  const cmd = script(`process.stdout.write(JSON.stringify({ sprint: null, issues: [], related: [
    { key: 'A-9', summary: 'Implement', oe: 'x', links: [{ type: 'Relates', key: 'A-1' }, { type: 5, key: 'A-2' }, null] },
    null,
    { summary: 'no key' }
  ] }));`);
  const r = await scriptAdapter({ sprint: cmd }).getSprint();
  assert.deepEqual(r.related, [{ key: 'A-9', summary: 'Implement', oe: null, links: [{ type: 'Relates', key: 'A-1' }] }]);
  assert.deepEqual(r.issues, []);
});

test('getSprint: malformed or empty related is omitted', async () => {
  for (const related of ['nope', [], [null]]) {
    const cmd = script(`process.stdout.write(JSON.stringify({ sprint: null, issues: [], related: ${JSON.stringify(related)} }));`);
    assert.deepEqual(await scriptAdapter({ sprint: cmd }).getSprint(), { sprint: null, issues: [] });
  }
});

test('getSprint: sends {} on stdin', async () => {
  const cmd = script(`let s = ''; process.stdin.on('data', (d) => (s += d)); process.stdin.on('end', () => process.stdout.write(JSON.stringify({ sprint: { name: s }, issues: [] })));`);
  const r = await scriptAdapter({ sprint: cmd }).getSprint();
  assert.equal(r.sprint!.name, '{}');
});

test('getSprint: null sprint returns empty result', async () => {
  const cmd = script(`process.stdout.write('{"sprint":null,"issues":[]}');`);
  assert.deepEqual(await scriptAdapter({ sprint: cmd }).getSprint(), { sprint: null, issues: [] });
});

test('getSprint: bad stdout is a format error', async () => {
  await assert.rejects(scriptAdapter({ sprint: script(`process.stdout.write('hello');`) }).getSprint(), /Script sprint trả về sai định dạng/);
  await assert.rejects(scriptAdapter({ sprint: script(`process.stdout.write('{"sprint":null}');`) }).getSprint(), /Script sprint trả về sai định dạng/);
});

test('getSprint: large output (200 KB) does not hang', async () => {
  const cmd = script(`const big = 'x'.repeat(200 * 1024); process.stderr.write(big + '\\n'); process.stdout.write(JSON.stringify({ sprint: null, issues: [{ key: 'A-1', description: big }] }));`);
  const r = await scriptAdapter({ sprint: cmd }).getSprint();
  assert.equal(r.issues[0]!.key, 'A-1');
  assert.equal((r.issues[0]!.description as string).length, 200 * 1024);
});

test('logWork: stdin shape with defaults applied', async () => {
  const rec = recorder();
  await scriptAdapter({ worklog: rec.cmd }).logWork('A-1', { minutes: 90, started: '2026-12-01T09:00:00.000+0700', comment: undefined, remainingMinutes: undefined });
  assert.deepEqual(rec.read(), { key: 'A-1', minutes: 90, started: '2026-12-01T09:00:00.000+0700', comment: '', remainingMinutes: null });
});

test('transition: stdin shape', async () => {
  const rec = recorder();
  await scriptAdapter({ transition: rec.cmd }).transition('A-2', 'done');
  assert.deepEqual(rec.read(), { key: 'A-2', to: 'done' });
});

test('non-zero exit: last non-empty stderr line is the error', async () => {
  const cmd = script(`process.stderr.write('debug\\nKhông có transition\\n\\n'); process.exit(3);`);
  await assert.rejects(scriptAdapter({ transition: cmd }).transition('A-1', 'done'), (e: Error) => e.message === 'Không có transition');
});

test('non-zero exit with empty stderr: generic message with exit code', async () => {
  const cmd = script(`process.exit(4);`);
  await assert.rejects(scriptAdapter({ worklog: cmd }).logWork('A-1', { minutes: 1, started: 's' }), (e: Error) => e.message === 'Script lỗi (exit 4)');
});

test('stderr line is truncated to 300 chars', async () => {
  const cmd = script(`process.stderr.write('e'.repeat(500) + '\\n'); process.exit(1);`);
  await assert.rejects(scriptAdapter({ sprint: cmd }).getSprint(), (e: Error) => e.message.length === 300);
});

test('command not found is a failure, not success', async () => {
  await assert.rejects(scriptAdapter({ worklog: 'definitely-not-a-command-xyz' }).logWork('A-1', { minutes: 1, started: 's' }));
});

test('script that exits without reading stdin resolves (no EPIPE crash)', async () => {
  await scriptAdapter({ worklog: 'node -e "process.exit(0)"' }).logWork('A-1', { minutes: 1, started: 's' });
});

test('timeout: kills the script and reports the limit', async () => {
  const cmd = script(`setTimeout(() => {}, 10000);`);
  await assert.rejects(scriptAdapter({ sprint: cmd, timeoutMs: 300 }).getSprint(), (e: Error) => e.message === 'Script quá 0.3 giây, đã dừng');
});

test('missing command: adapter builds, each call names its own variable', async () => {
  const a = scriptAdapter({});
  assert.equal(a.name, 'script');
  await assert.rejects(a.getSprint(), /Chưa cấu hình JIRA_SCRIPT_SPRINT/);
  await assert.rejects(a.logWork('A-1', { minutes: 1, started: 's' }), /Chưa cấu hình JIRA_SCRIPT_WORKLOG/);
  await assert.rejects(a.transition('A-1', 'done'), /Chưa cấu hình JIRA_SCRIPT_TRANSITION/);
});

test('adapterFromEnv picks the script adapter', () => {
  assert.equal(adapterFromEnv({ TRACKER: 'script' }).name, 'script');
});

test('timeout: the script started by the shell is killed too (no late Jira write)', async () => {
  const marker = path.join(dir, `late-${seq++}.txt`);
  // Two commands: the shell cannot exec the script in place, so the script is a grandchild of spawn.
  const cmd = `${script(`setTimeout(() => require('fs').writeFileSync(${JSON.stringify(marker)}, 'x'), 800);`)} && echo done`;
  await assert.rejects(scriptAdapter({ worklog: cmd, timeoutMs: 200 }).logWork('A-1', { minutes: 1 }), /Script quá/);
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(fs.existsSync(marker), false);
});

test('getIssueContext: sends {key} on stdin and returns description and comments (no pages)', async () => {
  const seen = path.join(dir, `ctx-stdin-${seq++}.json`);
  const cmd = script(`require('fs').writeFileSync(${JSON.stringify(seen)}, require('fs').readFileSync(0, 'utf8'));
    process.stdout.write(JSON.stringify({ key: 'A-1', description: 'd', comments: [{ author: 'Ann', created: 'x', body: 'b' }] }));`);
  const r = await scriptAdapter({ context: cmd }).getIssueContext!('A-1');
  assert.deepEqual(JSON.parse(fs.readFileSync(seen, 'utf8')), { key: 'A-1' });
  assert.deepEqual(r, { description: 'd', comments: [{ author: 'Ann', created: 'x', body: 'b' }] });
});

test('getIssueContext: a null description is accepted', async () => {
  const cmd = script(`process.stdout.write(JSON.stringify({ description: null, comments: [] }));`);
  const r = await scriptAdapter({ context: cmd }).getIssueContext!('A-1');
  assert.equal(r.description, null);
  assert.deepEqual(r.comments, []);
});

test('getIssueContext: bad stdout or a missing comments array is a format error', async () => {
  await assert.rejects(scriptAdapter({ context: script(`process.stdout.write('hello');`) }).getIssueContext!('A-1'), /Script context trả về sai định dạng/);
  await assert.rejects(scriptAdapter({ context: script(`process.stdout.write('{"description":"d"}');`) }).getIssueContext!('A-1'), /Script context trả về sai định dạng/);
  await assert.rejects(scriptAdapter({ context: script(`process.stdout.write('{"description":5,"comments":[]}');`) }).getIssueContext!('A-1'), /Script context trả về sai định dạng/);
});

test('getIssueContext: an old script that still returns pages names DOCS_SCRIPT_PAGE', async () => {
  const cmd = script(`process.stdout.write('{"description":"d","comments":[],"pages":[]}');`);
  await assert.rejects(scriptAdapter({ context: cmd }).getIssueContext!('A-1'), /Script context: "pages" đã chuyển sang DOCS_SCRIPT_PAGE \(docs\/08 mục 4\)/);
});

test('getIssueContext: without JIRA_SCRIPT_CONTEXT the adapter has no getIssueContext', () => {
  assert.equal(scriptAdapter({ sprint: 'x' }).getIssueContext, undefined);
  assert.equal(adapterFromEnv({ TRACKER: 'script', JIRA_SCRIPT_SPRINT: 'x' }).getIssueContext, undefined);
  assert.equal(typeof adapterFromEnv({ TRACKER: 'script', JIRA_SCRIPT_CONTEXT: 'x' }).getIssueContext, 'function');
});

test('agentAccess: context-files only when the script adapter can fetch context', () => {
  assert.deepEqual(scriptAdapter({ context: 'x' }).agentAccess(), { via: 'context-files' });
  assert.deepEqual(scriptAdapter({ sprint: 'x' }).agentAccess(), { via: 'none' });
  assert.deepEqual(adapterFromEnv({ TRACKER: 'script', JIRA_SCRIPT_SPRINT: 'x' }).agentAccess(), { via: 'none' });
});
