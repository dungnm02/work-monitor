import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentAdapter, buildSyncPrompt, normaliseIssues, SPRINT_SHAPE, type AgentAdapter, type McpConfig } from '../src/jira/agent.ts';
import { adapterFromEnv, reviewJql } from '../src/jira/index.ts';
import type { AgentCli, AgentRunRequest } from '../src/ports/agent-cli.ts';
import { createAgentClis } from '../src/services/agent-cli/index.ts';

const MCP: McpConfig = { server: 'atlassian', site: 'x.atlassian.net', boardId: '34', startField: 'customfield_10015' };
const AGENTS = createAgentClis();
const claude = AGENTS.get('claude');
const gemini = AGENTS.get('gemini');
// The real adapter's capabilities / parse / childEnv, with a command that never spawns.
const fakeAgent = (command: AgentCli['command'], name = 'claude'): AgentCli => ({ ...AGENTS.get(name), command });

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wm-agent-')), 'sprint.json');

// Fake agent: reads the prompt on stdin, then writes a sprint to the file named by WM_SPRINT.
const FAKE_SYNC = "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{require('fs').writeFileSync(process.env.WM_SPRINT,JSON.stringify({sprint:{name:'S9'},issues:[]}));});";

test('getSprint: missing file, valid file, wrong shape', async () => {
  const file = tmpFile();
  const a = agentAdapter({ file, agent: claude });
  await assert.rejects(a.getSprint(), /Chưa đồng bộ/);
  fs.writeFileSync(file, JSON.stringify({ sprint: { name: 'S1' }, issues: [{ key: 'ABC-1' }] }));
  assert.deepEqual(await a.getSprint(), { sprint: { name: 'S1' }, issues: [{ key: 'ABC-1' }] });
  fs.writeFileSync(file, JSON.stringify({ sprint: null }));
  await assert.rejects(a.getSprint(), /sai định dạng/);
});

test('logWork appends to the outbox; pending() counts ids without a done line', async () => {
  const file = tmpFile();
  const dir = path.dirname(file);
  const a = agentAdapter({ file, agent: claude });
  assert.equal(a.pending(), 0);
  await a.logWork('ABC-1', { minutes: 30, started: '2026-11-30T09:00:00.000+0000', comment: 'x', remainingMinutes: null });
  await a.logWork('ABC-2', { minutes: 60, started: '2026-11-30T10:00:00.000+0000', remainingMinutes: 120 });
  const lines = fs.readFileSync(path.join(dir, 'worklog-outbox.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[1]!.comment, '');
  assert.equal(lines[1]!.remainingMinutes, 120);
  assert.equal(a.pending(), 2);
  fs.writeFileSync(path.join(dir, 'worklog-done.jsonl'), `${JSON.stringify({ id: lines[0]!.id, ok: true })}\nnot json\n`);
  assert.equal(a.pending(), 1);
  assert.equal(a.syncState().pending, 1);
});

test('logWork / transition return the outbox line id; failures() reports done ok:false lines, closed by dismiss/retry events', async () => {
  const file = tmpFile();
  const dir = path.dirname(file);
  const a = agentAdapter({ file, agent: claude });
  const worklogId = await a.logWork('ABC-1', { minutes: 90, started: '2026-11-30T09:00:00.000+0000', comment: 'x', remainingMinutes: null });
  const transitionId = await a.transition('ABC-2', 'done');
  const lines = fs.readFileSync(path.join(dir, 'worklog-outbox.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual([lines[0]!.id, lines[1]!.id], [worklogId, transitionId], 'the adapter returns the line it queued');
  assert.deepEqual(a.failures([]), [], 'no done line yet');

  fs.writeFileSync(path.join(dir, 'worklog-done.jsonl'), `${JSON.stringify({ id: worklogId, ok: false, error: 'mất mạng' })}\n${JSON.stringify({ id: transitionId, ok: true })}\n`);
  const [failed] = a.failures([]);
  assert.deepEqual(
    { id: failed!.id, key: failed!.key, type: failed!.type, minutes: failed!.minutes, error: failed!.error, at: failed!.at },
    { id: worklogId, key: 'ABC-1', type: 'worklog', minutes: 90, error: 'mất mạng', at: lines[0]!.at },
  );
  assert.deepEqual(a.failures([{ event: 'outbox-dismiss', id: worklogId }]), []);
  assert.deepEqual(a.failures([{ event: 'outbox-retry', id: worklogId, newId: 'x' }]), []);

  fs.writeFileSync(path.join(dir, 'worklog-done.jsonl'), `${JSON.stringify({ id: worklogId, ok: true })}\n${JSON.stringify({ id: transitionId, ok: false, error: 'bị khoá' })}\n`);
  const [tr] = a.failures([]);
  assert.deepEqual({ key: tr!.key, type: tr!.type, to: tr!.to, error: tr!.error, at: tr!.at }, { key: 'ABC-2', type: 'transition', to: 'done', error: 'bị khoá', at: lines[1]!.at });
});

test('retry: queues the same payload under a new id; an unknown id returns null; the old failure stays closed', async () => {
  const file = tmpFile();
  const dir = path.dirname(file);
  const a = agentAdapter({ file, agent: claude });
  const marker = 'wm:ab12cd34';
  const id = (await a.logWork('ABC-1', { minutes: 30, started: '2026-11-30T09:00:00.000+0000', comment: 'x', remainingMinutes: 60, marker }))!;
  assert.equal(a.retry('no-such-id'), null);
  const newId = a.retry(id);
  assert.ok(newId && newId !== id);
  const lines = fs.readFileSync(path.join(dir, 'worklog-outbox.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  const payload = (line: any) => { const { id: _id, at: _at, ...rest } = line; return rest; };
  assert.deepEqual(payload(lines[1]), payload(lines[0]), 'the payload is copied, only id and at change');
  assert.equal(lines[1]!.marker, marker, 'the retry keeps the marker');
  assert.match(lines[1]!.comment, /\[wm:ab12cd34\]$/, 'the queued comment already ends with the marker');

  fs.writeFileSync(path.join(dir, 'worklog-done.jsonl'), `${JSON.stringify({ id, ok: false, error: 'mất mạng' })}\n${JSON.stringify({ id: newId, ok: false, error: 'vẫn lỗi' })}\n`);
  assert.deepEqual(a.failures([{ event: 'outbox-retry', id, newId }]).map((f) => f.id), [newId], 'the old line stays closed; the retry carries the failure');
});

test('sync: runs the fake agent, writes the sprint, reports state; a second sync while running is refused', async () => {
  const file = tmpFile();
  let onDone;
  const finished = new Promise((r) => { onDone = r; });
  const commandFor = () => ({ cmd: process.execPath, args: ['-e', FAKE_SYNC], env: { WM_SPRINT: file } });
  const a = agentAdapter({ file, agent: fakeAgent(commandFor), onDone });
  assert.equal(a.sync(), true);
  assert.equal(a.sync(), false);
  await finished;
  assert.equal((await a.getSprint()).sprint!.name, 'S9');
  const st = a.syncState();
  assert.equal(st.syncing, false);
  assert.equal(st.syncError, null);
  assert.ok(st.lastSync);
});

test('sync: non-zero exit -> syncError names the exit code and the log', async () => {
  const file = tmpFile();
  let onDone;
  const finished = new Promise((r) => { onDone = r; });
  const commandFor = () => ({ cmd: process.execPath, args: ['-e', 'process.stdin.resume();process.stdin.on("end",()=>process.exit(2))'] });
  const a = agentAdapter({ file, agent: fakeAgent(commandFor), onDone });
  a.sync();
  await finished;
  assert.match(a.syncState().syncError!, /exit 2/);
  assert.equal(a.syncState().syncing, false);
});

test('sync: exit 0 without writing the sprint file -> syncError', async () => {
  const file = tmpFile();
  let onDone;
  const finished = new Promise((r) => { onDone = r; });
  const commandFor = () => ({ cmd: process.execPath, args: ['-e', 'process.stdin.resume();process.stdin.on("end",()=>process.exit(0))'] });
  const a = agentAdapter({ file, agent: fakeAgent(commandFor), onDone });
  a.sync();
  await finished;
  assert.match(a.syncState().syncError!, /không cập nhật/);
});

test('sync: a JSON-log harness gets the agent text in sync.log, not raw JSON events', async () => {
  const file = tmpFile();
  const logFile = path.join(path.dirname(file), 'sync.log');
  let onDone;
  const finished = new Promise((r) => { onDone = r; });
  const fake = "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{console.log(JSON.stringify({type:'system'}));console.log(JSON.stringify({type:'result',result:'sync done'}));require('fs').writeFileSync(process.env.WM_SPRINT,JSON.stringify({sprint:null,issues:[]}));});";
  const commandFor = () => ({ cmd: process.execPath, args: ['-e', fake], env: { WM_SPRINT: file } });
  const a = agentAdapter({ file, agent: fakeAgent(commandFor), onDone });
  a.sync();
  await finished;
  let log = '';
  for (let i = 0; i < 50 && !/sync done/.test(log); i++) { await new Promise((r) => setTimeout(r, 20)); log = fs.readFileSync(logFile, 'utf8'); }
  assert.match(log, /^sync done$/m);
  assert.doesNotMatch(log, /"type":"result"/);
});

test('sync: a harness that cannot start -> syncError from the spawn error', async () => {
  const file = tmpFile();
  let onDone;
  const finished = new Promise((r) => { onDone = r; });
  const commandFor = () => ({ cmd: 'wm-no-such-binary-xyz', args: [] });
  const a = agentAdapter({ file, agent: fakeAgent(commandFor), onDone });
  a.sync();
  await finished;
  assert.ok(a.syncState().syncError);
  assert.equal(a.syncState().syncing, false);
});

test('sync passes purpose, grants and native tools to the AgentCli as one neutral request', () => {
  const file = tmpFile();
  const seen: AgentRunRequest[] = [];
  const agent = fakeAgent((req) => { seen.push(req); return { cmd: process.execPath, args: ['-e', ''] }; }, 'gemini');
  agentAdapter({ file, agent, tools: ['Bash'] }).sync();
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.purpose, 'tracker-sync');
  assert.deepEqual(seen[0]!.grants, []);
  assert.deepEqual(seen[0]!.nativeTools, ['Bash']);
  assert.deepEqual(seen[0]!.cwd, { path: path.dirname(file), isRepo: false });
  assert.equal(seen[0]!.session, null);
  assert.match(seen[0]!.prompt, /worklog-outbox\.jsonl/);
});

test('buildSyncPrompt names the outbox, done file, sprint file and skill', () => {
  const p = buildSyncPrompt({ file: '/w/sprint.json', outbox: '/w/worklog-outbox.jsonl', done: '/w/worklog-done.jsonl', skill: 'company-jira' });
  assert.match(p, /\/w\/worklog-outbox\.jsonl/);
  assert.match(p, /\/w\/worklog-done\.jsonl/);
  assert.match(p, /Overwrite \/w\/sprint\.json/);
  assert.match(p, /named "company-jira"/);
  assert.doesNotMatch(buildSyncPrompt({ file: 'a', outbox: 'b', done: 'c', skill: null }), /named/);
});

test('buildSyncPrompt with skillDir points at its SKILL.md; without it no SKILL.md line', () => {
  const skillDir = '/home/u/.agents/skills/managing-jira';
  const p = buildSyncPrompt({ file: '/w/sprint.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', skill: 'managing-jira', skillDir });
  assert.ok(p.includes(path.join(skillDir, 'SKILL.md')), 'prompt names the skill SKILL.md');
  assert.match(p, /read that file first/);
  assert.doesNotMatch(buildSyncPrompt({ file: 'a', outbox: 'b', done: 'c', skill: 'x' }), /SKILL\.md/);
});

test('sync on a harness that cannot grant MCP fails with a clear error instead of spawning', () => {
  const file = tmpFile();
  let calls = 0;
  // gemini's capabilities.mcp is 'none': the adapter returns { unsupported } for the write grant.
  const a = agentAdapter({ file, agent: gemini, onDone: () => { calls++; }, mcp: MCP });
  assert.equal(a.sync(), false);
  assert.match(a.syncState().syncError ?? '', /^Harness gemini không dùng được: gemini cannot grant MCP server atlassian$/);
  assert.equal(a.syncState().syncing, false);
  assert.equal(calls, 1, 'the board is told to re-read the sync state');
});

test('adapterFromEnv TRACKER=agent builds the agent adapter', () => {
  const a = adapterFromEnv({ TRACKER: 'agent', TRACKER_AGENT_HARNESS: 'claude', TRACKER_AGENT_FILE: tmpFile(), TRACKER_AGENT_NATIVE_TOOLS: 'Bash Read' }) as AgentAdapter;
  assert.equal(a.name, 'agent');
  assert.equal(typeof a.sync, 'function');
});

test('normaliseIssues: drops null / keyless issues, nulls bad dates and numbers, keeps the rest', () => {
  const out = normaliseIssues([null, 5, 'x', [], { summary: 'no key' }, { key: 'ABC-1', summary: 'ok', due: 'TBD', start: 20261203, oe: '8', remaining: 3, logged: NaN, loggedTotal: 2, subtask: false }]);
  assert.deepEqual(out, [{ key: 'ABC-1', summary: 'ok', due: null, start: null, oe: null, remaining: 3, logged: null, loggedTotal: 2, subtask: false }]);
  assert.deepEqual(normaliseIssues(null), []);
  assert.deepEqual(normaliseIssues([{ key: 'ABC-2', due: '2026-12-03' }]), [{ key: 'ABC-2', due: '2026-12-03' }]);
});

test('normaliseIssues: links keep good {type, key} pairs, drop bad entries, absent stays absent', () => {
  assert.deepEqual(normaliseIssues([{ key: 'ABC-1', links: [{ type: 'Relates', key: 'ABC-2' }, { type: '', key: 'ABC-3' }, { type: 'Relates' }, { key: 'ABC-4' }, null, 'x', [1]] }]), [
    { key: 'ABC-1', links: [{ type: 'Relates', key: 'ABC-2' }] },
  ]);
  assert.deepEqual(normaliseIssues([{ key: 'ABC-2', links: 'nope' }]), [{ key: 'ABC-2', links: [] }]);
  assert.deepEqual(normaliseIssues([{ key: 'ABC-3' }]), [{ key: 'ABC-3' }]);
});

test('buildSyncPrompt asks for links and keeps the description whole', () => {
  const p = buildSyncPrompt({ file: '/w/sprint.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl' });
  assert.match(p, /"links": \[\{ "type": "Relates", "key": "ABC-095" \}\]/);
  assert.match(p, /plain text, keep every URL, line breaks and section headings/);
  assert.match(p, /"key" the other issue/);
});

test('normaliseIssues: myWorklogs is a list of readable worklogs, a wrong type becomes null', () => {
  const started = '2026-12-01T09:00:00.000+0700';
  assert.deepEqual(
    normaliseIssues([{ key: 'A-1', myWorklogs: [{ started, minutes: 30, comment: 'x' }, { started: 'nope', minutes: 5 }, null, { started, minutes: 'x' }] }]),
    [{ key: 'A-1', myWorklogs: [{ started, minutes: 30, comment: 'x' }] }],
  );
  assert.deepEqual(normaliseIssues([{ key: 'A-1', myWorklogs: 'x' }]), [{ key: 'A-1', myWorklogs: null }]);
  assert.match(SPRINT_SHAPE, /"myWorklogs"/);
  assert.match(SPRINT_SHAPE, /only my worklogs since Monday of this week/);
});

test('getSprint: issues [null] from a malformed sprint file are filtered out', async () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify({ sprint: null, issues: [null] }));
  assert.deepEqual(await agentAdapter({ file, agent: claude }).getSprint(), { sprint: null, issues: [] });
});

test('transition: a typed outbox line, counted by pending(), applied by the sync prompt', async () => {
  const file = tmpFile();
  const dir = path.dirname(file);
  const a = agentAdapter({ file, agent: claude });
  await a.logWork('ABC-1', { minutes: 30, started: '2026-11-30T09:00:00.000+0000', remainingMinutes: null });
  await a.transition('ABC-2', 'indeterminate');
  const lines = fs.readFileSync(path.join(dir, 'worklog-outbox.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines[0]!.type, undefined, 'worklog lines have no type');
  assert.deepEqual({ type: lines[1]!.type, key: lines[1]!.key, to: lines[1]!.to }, { type: 'transition', key: 'ABC-2', to: 'indeterminate' });
  assert.ok(lines[1]!.id && lines[1]!.at);
  assert.equal(a.pending(), 2);
  fs.writeFileSync(path.join(dir, 'worklog-done.jsonl'), `${JSON.stringify({ id: lines[1]!.id, ok: true })}\n`);
  assert.equal(a.pending(), 1);
});

test('buildSyncPrompt: Step 1 handles "type":"transition" lines as status changes', () => {
  const p = buildSyncPrompt({ file: '/w/sprint.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', skill: null });
  assert.match(p, /"type":"transition"/);
  assert.match(p, /one of "In Progress" \(in that order\) when "to" is "indeterminate"/);
  assert.match(p, /one of "Done" \(in that order\) when "to" is "done"/);
  assert.match(p, /without "type" is a worklog/);
  assert.match(p, /Never apply the same id twice/);
});

test('buildSyncPrompt: both branches check the worklog marker before logging an outbox line again', () => {
  for (const mcp of [null, MCP]) {
    const p = buildSyncPrompt({ file: '/w/s.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', mcp });
    assert.match(p, /worklogs already on that issue/);
    assert.match(p, /"marker" \(e\.g\. "wm:ab12cd34"\)/);
    assert.match(p, /do not log it again/);
  }
});

test('buildSyncPrompt: both branches name the target statuses in priority order and refuse a category fallback', () => {
  const lists = { doneStatuses: ['Closed', 'Done'], progressStatuses: ['Doing', 'In Progress'] };
  for (const mcp of [null, MCP]) {
    const p = buildSyncPrompt({ file: '/w/s', outbox: '/w/o', done: '/w/d', mcp, ...lists });
    assert.match(p, /one of "Doing", "In Progress" \(in that order\) when "to" is "indeterminate"/);
    assert.match(p, /one of "Closed", "Done" \(in that order\) when "to" is "done"/);
    assert.match(p, /Never pick another status of the same category/);
    assert.match(p, /no transition to <names>/);
  }
});

test('agentAdapter passes the configured status names into the sync prompt', () => {
  const seen: AgentRunRequest[] = [];
  const agent = fakeAgent((req) => { seen.push(req); return { cmd: process.execPath, args: ['-e', ''] }; });
  agentAdapter({ file: tmpFile(), agent, doneStatuses: ['Closed'], progressStatuses: ['Doing'] }).sync();
  assert.match(seen[0]!.prompt, /one of "Doing" \(in that order\) when "to" is "indeterminate"/);
  assert.match(seen[0]!.prompt, /one of "Closed" \(in that order\) when "to" is "done"/);
});

test('agentAdapter passes the configured classify rules into the sync prompt', () => {
  const seen: AgentRunRequest[] = [];
  const agent = fakeAgent((req) => { seen.push(req); return { cmd: process.execPath, args: ['-e', ''] }; });
  agentAdapter({ file: tmpFile(), agent, mcp: MCP, classify: { reviewRegex: /\bsoát\b/i, parentReviewRegex: /^CR/i, excludeRegex: /fix/i } }).sync();
  assert.match(seen[0]!.prompt, /summary ~ "soát"/);
  assert.ok(seen[0]!.prompt.includes('/\\bsoát\\b/i'));
});

test('pendingTransitions: issue -> to of unfinished transition lines (newest wins); worklogs and done lines ignored', async () => {
  const file = tmpFile();
  const dir = path.dirname(file);
  const a = agentAdapter({ file, agent: claude });
  assert.equal(a.pendingTransitions().size, 0);
  await a.transition('ABC-2', 'done');
  await a.transition('ABC-3', 'indeterminate');
  await a.logWork('ABC-2', { minutes: 30, started: '2026-11-30T09:00:00.000+0000', remainingMinutes: null });
  await a.transition('ABC-2', 'indeterminate');
  assert.deepEqual([...a.pendingTransitions()], [['ABC-2', 'indeterminate'], ['ABC-3', 'indeterminate']], 'newest line for ABC-2 wins');
  const outbox = fs.readFileSync(path.join(dir, 'worklog-outbox.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  fs.writeFileSync(path.join(dir, 'worklog-done.jsonl'), `${JSON.stringify({ id: outbox[1]!.id, ok: true })}\n`);
  assert.deepEqual([...a.pendingTransitions()], [['ABC-2', 'indeterminate']], 'ABC-3 is done now; the newer ABC-2 line is still pending');
  fs.writeFileSync(path.join(dir, 'worklog-done.jsonl'), outbox.map((o) => `${JSON.stringify({ id: o.id, ok: true })}\n`).join(''));
  assert.equal(a.pendingTransitions().size, 0, 'all done');
});

test('getSprint: related is normalised and omitted when absent or empty', async () => {
  const file = tmpFile();
  const a = agentAdapter({ file, agent: claude });
  fs.writeFileSync(file, JSON.stringify({ sprint: null, issues: [], related: [
    { key: 'ABC-9', summary: 'Implement', oe: 'x', links: [{ type: 'Relates', key: 'ABC-1' }, { type: 5, key: 'ABC-2' }, null] },
    null,
    { summary: 'no key' },
  ] }));
  const withRelated = await a.getSprint();
  assert.deepEqual(withRelated.related, [{ key: 'ABC-9', summary: 'Implement', oe: null, links: [{ type: 'Relates', key: 'ABC-1' }] }]);
  assert.deepEqual(withRelated.issues, []);
  fs.writeFileSync(file, JSON.stringify({ sprint: null, issues: [], related: 'nope' }));
  assert.deepEqual(await a.getSprint(), { sprint: null, issues: [] });
  fs.writeFileSync(file, JSON.stringify({ sprint: null, issues: [], related: [] }));
  assert.deepEqual(await a.getSprint(), { sprint: null, issues: [] });
});

test('buildSyncPrompt: both branches ask for full links on every review parent and a top-level related tree', () => {
  for (const mcp of [null, MCP]) {
    const p = buildSyncPrompt({ file: '/w/s.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', mcp });
    assert.match(p, /Review parent/);
    assert.match(p, /full "links" array/);
    assert.match(p, /also for review sub-tasks already in the sprint/);
    assert.match(p, /fetch the parent issue's links|fetch the parent's links/);
    assert.match(p, /the first relates-to link/);
    assert.match(p, /take the first relates-to link in its "links" other than the review sub-task or the parent itself/);
    assert.match(p, /all its sub-tasks \(including Analyze, with their descriptions\)/);
    assert.match(p, /only entries whose key is not already listed in "issues"/);
    assert.match(p, /never add missing or other entries to "issues"/);
    assert.match(p, /use \[\] when there are none/);
  }
});

test('SPRINT_SHAPE documents the top-level related array', () => {
  assert.match(SPRINT_SHAPE, /"related": \[/);
  assert.match(SPRINT_SHAPE, /never shown as cards/);
  assert.match(SPRINT_SHAPE, /Analyze/);
  assert.match(SPRINT_SHAPE, /the first relates-to link/);
  assert.match(SPRINT_SHAPE, /take the first relates-to link in its "links" other than the review sub-task or the parent itself/);
  assert.match(SPRINT_SHAPE, /only entries whose key is not already in "issues"/);
  assert.match(SPRINT_SHAPE, /never add missing or other entries to "issues"/);
  assert.match(SPRINT_SHAPE, /use \[\] when there are none/i);
});

test('buildSyncPrompt with mcp names the granted Jira tools, never a harness tool string', () => {
  const p = buildSyncPrompt({ file: '/w/sprint.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', skill: 'company-jira', mcp: MCP });
  assert.match(p, /Jira tools granted to this run \(MCP server atlassian\)/);
  assert.match(p, /"x\.atlassian\.net" as cloudId/);
  assert.match(p, /addOrEditJiraIssueWorklog/);
  assert.match(p, /listJiraIssueTransitions/);
  assert.match(p, /boardId: 34/);
  assert.match(p, /"issuelinks"/, 'the MCP search asks for links too');
  assert.doesNotMatch(p, /mcp__/);
  assert.doesNotMatch(p, /company Jira skill/);
});

test('buildSyncPrompt: MCP path reads the review sub-tasks outside the sprint with the review JQL', () => {
  const p = buildSyncPrompt({ file: '/w/s.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', mcp: MCP });
  assert.ok(p.includes(`\`${reviewJql('<sprint start date, YYYY-MM-DD>')}\``), 'the JQL with the sprint start placeholder');
  assert.match(p, /resolved >= "<sprint start date, YYYY-MM-DD>" OR updated >= "<sprint start date, YYYY-MM-DD>"/);
  assert.ok(p.includes(`\`${reviewJql(null)}\``), 'the open-only JQL for no active sprint');
  assert.match(p, /parentKey null, url, links\) when its summary matches \/\^review\/i/);
  assert.match(p, /the sprint is null/);
});

test('buildSyncPrompt: the company skill path asks for the same review sub-tasks in plain words', () => {
  const p = buildSyncPrompt({ file: '/w/s.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', skill: 'company-jira' });
  assert.match(p, /title matches \/\\breview\\b\/i and does not match \/fix\/i and that is not in the sprint/);
  assert.match(p, /parent's title matches \/\^review\/i/);
  assert.doesNotMatch(p, /resolved >=|updated >=/);
});

test('buildSyncPrompt uses the configured classify rules for the review JQL and matching text in both branches', () => {
  const classify = { reviewRegex: /\bsoát\b/i, parentReviewRegex: /^CR/i, excludeRegex: /fix/i };
  const mcp = buildSyncPrompt({ file: '/w/s.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', mcp: MCP, classify });
  assert.ok(mcp.includes(`\`${reviewJql('<sprint start date, YYYY-MM-DD>', /\bsoát\b/i)}\``), 'MCP JQL uses the custom review term');
  assert.ok(mcp.includes(`\`${reviewJql(null, /\bsoát\b/i)}\``), 'MCP open-only JQL uses the custom review term');
  for (const re of ['/\\bsoát\\b/i', '/^CR/i', '/fix/i']) assert.ok(mcp.includes(re), `MCP prompt shows ${re}`);
  const skill = buildSyncPrompt({ file: '/w/s.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', skill: 'company-jira', classify });
  for (const re of ['/\\bsoát\\b/i', '/^CR/i', '/fix/i']) assert.ok(skill.includes(re), `skill prompt shows ${re}`);

  const complex = { reviewRegex: /(soát|CR)/i, parentReviewRegex: /^CR/i, excludeRegex: /fix/i };
  const p = buildSyncPrompt({ file: '/w/s.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', mcp: MCP, classify: complex });
  assert.ok(p.includes(`\`${reviewJql(null, complex.reviewRegex)}\``), 'complex regex builds the JQL without a summary clause');
  assert.equal(reviewJql('2026-11-30', complex.reviewRegex).includes('summary ~'), false);
  assert.ok(p.includes('/(soát|CR)/i'));
});

test('agentAdapter with mcp grants one mcp write grant and keeps the extra tools; the skill path grants the skill dir', () => {
  const seen: AgentRunRequest[] = [];
  const agent = fakeAgent((req) => { seen.push(req); return { cmd: process.execPath, args: ['-e', ''] }; });
  agentAdapter({ file: tmpFile(), agent, tools: ['Bash'], skillDir: '/s', mcp: MCP }).sync();
  assert.deepEqual(seen[0]!.grants, [{ kind: 'mcp', server: 'atlassian', access: 'write' }]);
  assert.deepEqual(seen[0]!.nativeTools, ['Bash']);
  agentAdapter({ file: tmpFile(), agent, tools: [], skillDir: '/s' }).sync();
  assert.deepEqual(seen[1]!.grants, [{ kind: 'skill-dir', path: '/s' }]);
});

test('agentAccess: an mcp tracker exposes its read tools and site; the skill path exposes none', () => {
  assert.deepEqual(agentAdapter({ file: tmpFile(), agent: claude, mcp: MCP }).agentAccess(), {
    via: 'tools',
    tools: [{ kind: 'mcp', server: 'atlassian', access: 'read' }],
    site: 'x.atlassian.net',
  });
  assert.deepEqual(agentAdapter({ file: tmpFile(), agent: claude, skill: 'company-jira' }).agentAccess(), { via: 'none' });
});
