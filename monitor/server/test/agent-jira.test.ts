import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentAdapter, buildSyncPrompt, normaliseIssues, MCP_TOOLS, type AgentAdapter } from '../src/jira/agent.ts';
import { adapterFromEnv } from '../src/jira/index.ts';
import { harnessCommand } from '../src/runner/index.ts';

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wm-agent-')), 'sprint.json');

// Fake agent: reads the prompt on stdin, then writes a sprint to the file named by WM_SPRINT.
const FAKE_SYNC = "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{require('fs').writeFileSync(process.env.WM_SPRINT,JSON.stringify({sprint:{name:'S9'},issues:[]}));});";

test('getSprint: missing file, valid file, wrong shape', async () => {
  const file = tmpFile();
  const a = agentAdapter({ file, harness: 'claude' });
  await assert.rejects(a.getSprint(), /Chưa đồng bộ/);
  fs.writeFileSync(file, JSON.stringify({ sprint: { name: 'S1' }, issues: [{ key: 'ABC-1' }] }));
  assert.deepEqual(await a.getSprint(), { sprint: { name: 'S1' }, issues: [{ key: 'ABC-1' }] });
  fs.writeFileSync(file, JSON.stringify({ sprint: null }));
  await assert.rejects(a.getSprint(), /sai định dạng/);
});

test('logWork appends to the outbox; pending() counts ids without a done line', async () => {
  const file = tmpFile();
  const dir = path.dirname(file);
  const a = agentAdapter({ file, harness: 'claude' });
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

test('sync: runs the fake agent, writes the sprint, reports state; a second sync while running is refused', async () => {
  const file = tmpFile();
  let onDone;
  const finished = new Promise((r) => { onDone = r; });
  const commandFor = () => ({ cmd: process.execPath, args: ['-e', FAKE_SYNC], env: { WM_SPRINT: file } });
  const a = agentAdapter({ file, harness: 'claude', commandFor, onDone });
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
  const a = agentAdapter({ file, harness: 'claude', commandFor, onDone });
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
  const a = agentAdapter({ file, harness: 'claude', commandFor, onDone });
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
  const a = agentAdapter({ file, harness: 'claude', commandFor, onDone });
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
  const a = agentAdapter({ file, harness: 'claude', commandFor, onDone });
  a.sync();
  await finished;
  assert.ok(a.syncState().syncError);
  assert.equal(a.syncState().syncing, false);
});

test('sync passes harness, tools and skill to the command builder', () => {
  const file = tmpFile();
  const seen: unknown[] = [];
  const commandFor = (h: string, action: unknown, platform: string) => { seen.push([h, action, platform]); return { cmd: process.execPath, args: ['-e', ''] }; };
  agentAdapter({ file, harness: 'gemini', commandFor, platform: 'linux', tools: ['Bash'] }).sync();
  assert.deepEqual(seen, [['gemini', { sync: true, tools: ['Bash'], dirs: [] }, 'linux']]);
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

test('harnessCommand for sync: claude gets --allowedTools and no session; gemini gets --allowed-tools', () => {
  const c = harnessCommand('claude', { sync: true, tools: ['Bash(foo)'] }, 'linux');
  assert.equal(c.args[c.args.indexOf('--allowedTools') + 1], 'Bash(foo)');
  assert.ok(!c.args.includes('--session-id') && !c.args.includes('--resume'));
  const g = harnessCommand('gemini', { sync: true, tools: ['Bash'] }, 'linux');
  assert.equal(g.args[g.args.indexOf('--allowed-tools') + 1], 'Bash');
  assert.ok(!harnessCommand('claude', { sync: true, tools: [] }, 'linux').args.includes('--allowedTools'));
});

test('adapterFromEnv JIRA_ADAPTER=agent builds the agent adapter', () => {
  const a = adapterFromEnv({ JIRA_ADAPTER: 'agent', JIRA_SPRINT_FILE: tmpFile(), JIRA_SYNC_TOOLS: 'Bash Read' }) as AgentAdapter;
  assert.equal(a.name, 'agent');
  assert.equal(typeof a.sync, 'function');
});

test('normaliseIssues: drops null / keyless issues, nulls bad dates and numbers, keeps the rest', () => {
  const out = normaliseIssues([null, 5, 'x', [], { summary: 'no key' }, { key: 'ABC-1', summary: 'ok', due: 'TBD', start: 20261203, oe: '8', remaining: 3, logged: NaN, loggedTotal: 2, subtask: false }]);
  assert.deepEqual(out, [{ key: 'ABC-1', summary: 'ok', due: null, start: null, oe: null, remaining: 3, logged: null, loggedTotal: 2, subtask: false }]);
  assert.deepEqual(normaliseIssues(null), []);
  assert.deepEqual(normaliseIssues([{ key: 'ABC-2', due: '2026-12-03' }]), [{ key: 'ABC-2', due: '2026-12-03' }]);
});

test('getSprint: issues [null] from a malformed sprint file are filtered out', async () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify({ sprint: null, issues: [null] }));
  assert.deepEqual(await agentAdapter({ file, harness: 'claude' }).getSprint(), { sprint: null, issues: [] });
});

test('transition: a typed outbox line, counted by pending(), applied by the sync prompt', async () => {
  const file = tmpFile();
  const dir = path.dirname(file);
  const a = agentAdapter({ file, harness: 'claude' });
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
  assert.match(p, /"indeterminate" = In Progress/);
  assert.match(p, /"done" = Done/);
  assert.match(p, /without "type" is a worklog/);
  assert.match(p, /Never apply the same id twice/);
});

test('pendingTransitions: issue -> to of unfinished transition lines (newest wins); worklogs and done lines ignored', async () => {
  const file = tmpFile();
  const dir = path.dirname(file);
  const a = agentAdapter({ file, harness: 'claude' });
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

test('buildSyncPrompt with mcp reaches Jira through the Atlassian MCP, not the company skill', () => {
  const p = buildSyncPrompt({ file: '/w/sprint.json', outbox: '/w/o.jsonl', done: '/w/d.jsonl', skill: 'company-jira', mcp: { site: 'x.atlassian.net', boardId: '34', startField: 'customfield_10015' } });
  assert.match(p, /"x\.atlassian\.net" as cloudId/);
  assert.match(p, /addOrEditJiraIssueWorklog/);
  assert.match(p, /listJiraIssueTransitions/);
  assert.match(p, /boardId: 34/);
  assert.doesNotMatch(p, /company Jira skill/);
});

test('agentAdapter with mcp passes MCP_TOOLS then the extra tools, and no skill dirs', () => {
  const seen: { tools: string[]; dirs: string[] }[] = [];
  const commandFor = (h: string, action: { tools: string[]; dirs: string[] }) => { seen.push(action); return { cmd: process.execPath, args: ['-e', ''] }; };
  agentAdapter({ file: tmpFile(), harness: 'claude', commandFor, tools: ['Bash'], skillDir: '/s', mcp: { site: 'x.atlassian.net', boardId: '34', startField: 'customfield_10015' } }).sync();
  assert.deepEqual(seen[0]!.tools, [...MCP_TOOLS, 'Bash']);
  assert.deepEqual(seen[0]!.dirs, []);
});
