import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { freePort } from '../../test/free-port.js';
import { gitCli } from '../src/services/vcs/git-cli.ts';
import { localDate, logDates } from '../src/board/time.ts';
import { ACTIONS } from '../src/runner/index.ts';

const SERVER = path.join(import.meta.dirname, '..', '..', 'server.js');
// Needed once server.js loads TypeScript modules (V2+); harmless before.
const NODE_FLAGS = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'];
const { ensure: ensureRepo, commitAll } = gitCli().history;
// Task context cache: every spawned server writes here, never to ~/.work-monitor.
const CONTEXT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-ctx-'));

// DOCS_SCRIPT_PAGE fixture for the context tests: page 101 has the marker and a mermaid block, 102 cannot be read.
function docsScript(dir: string): Record<string, string> {
  const file = path.join(dir, 'docs-page.js');
  fs.writeFileSync(file, [
    "let s = '';",
    "process.stdin.on('data', (d) => (s += d));",
    "process.stdin.on('end', () => {",
    "  const { url } = JSON.parse(s);",
    "  if (url.includes('/pages/102/')) { process.stderr.write('Không có quyền đọc\\n'); process.exit(1); }",
    "  const ok = url.includes('/pages/101/');",
    "  const markdown = ok ? 'CONTEXT_PAGE_MARKER\\n\\n```mermaid\\nflowchart TD\\n  A-->B\\n```' : '';",
    "  process.stdout.write(JSON.stringify({ title: ok ? 'Đặc tả luồng đăng nhập' : url, markdown }));",
    "});",
  ].join('\n'));
  return { DOCS: 'script', DOCS_SCRIPT_PAGE: `"${process.execPath}" "${file}"` };
}

// A board reply read as JSON (a JSON boundary): the assertions check its fields, so the test does not type each one.
async function jsonOf(res: Response): Promise<any> {
  return res.json();
}

// Polls until the spawned server answers GET /api/state with 200 (the port is up), then returns the state. A fixed
// delay flaked under parallel load; this waits as long as the server needs, up to 10 s, and fails if it exited.
async function waitForServer(base: string, child: ChildProcess, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = '';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) assert.fail(`server exited with code ${child.exitCode} before it answered`);
    try {
      const res = await fetch(`${base}/api/state`);
      if (res.ok) return await jsonOf(res);
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = (err as Error).message;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`server at ${base} did not answer within ${timeoutMs} ms (${lastError})`);
}

test('agent docs: listed in workflow order, served read-only, no path traversal', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  const docs = path.join(repo, '.agent-work', 'ABC-101');
  fs.mkdirSync(path.join(docs, 'runs'), { recursive: true });
  for (const f of ['zz-notes.md', 'PLAN.md', 'analysis.md', 'status.jsonl', 'runs/x.md']) fs.writeFileSync(path.join(docs, f), `content of ${f}`);
  fs.writeFileSync(path.join(repo, 'secret.md'), 'secret');
  fs.mkdirSync(path.join(repo, '.agent-work', 'ABC-102'));
  fs.writeFileSync(path.join(repo, '.agent-work', 'ABC-102', 'other.md'), 'other');
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, JSON.stringify({ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'move', column: 'doing', cwd: repo }) + '\n');

  const port = await freePort();
  const env = { ...process.env, WORK_MONITOR_PORT: String(port), WORK_MONITOR_EVENTS: events, WORK_MONITOR_CONTEXT_DIR: CONTEXT_DIR, TRACKER: 'mock', RUNNER_REPO: '', ...docsScript(tmp) };
  const child = spawn(process.execPath, [...NODE_FLAGS, SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  await waitForServer(base, child);

  // The mock adapter caches a context per card in the background: the cached docs replace the BA links.
  const cached = async (key: string) => {
    for (let i = 0; i < 100; i++) {
      const c = (await jsonOf(await fetch(`${base}/api/state`))).cards.find((x: any) => x.key === key);
      if (c.docs.some((d: any) => d.file === 'context/jira.md')) return c;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`${key}: context not cached`);
  };
  const card = await cached('ABC-101');
  assert.deepEqual(card.docs.map((d: any) => d.label), [
    'Jira',
    'Đặc tả luồng đăng nhập',
    'https://example.atlassian.net/wiki/spaces/ABC/pages/102/Locked',
    'analysis.md',
    'PLAN.md',
    'zz-notes.md',
  ]);
  assert.deepEqual((await cached('ABC-102')).docs.map((d: any) => d.label), ['Jira'], 'empty cached context: no BA link, no agent docs (no event cwd)');

  const doc = async (key: string, file: string) => {
    const res = await fetch(`${base}/api/doc?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}`);
    return [res.status, await res.text()] as const;
  };
  assert.deepEqual(await doc('ABC-101', 'analysis.md'), [200, 'content of analysis.md']);
  for (const [key, file] of [['ABC-101', '../../secret.md'], ['ABC-101', path.join(repo, 'secret.md')], ['ABC-101', 'status.jsonl'], ['ABC-101', 'runs/x.md'], ['ABC-102', 'other.md'], ['../ABC-102', 'other.md']] as [string, string][]) {
    assert.equal((await doc(key, file))[0], 404, `${key} ${file}`);
  }

  // DNS rebinding: a foreign Host header is refused on GET and POST.
  const status = (method: string, host: string) => new Promise<number | undefined>((resolve, reject) => {
    http.request({ host: '127.0.0.1', port, method, path: '/api/doc?key=ABC-101&file=analysis.md', headers: { Host: host } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end();
  });
  assert.equal(await status('GET', 'evil.example:' + port), 403);
  assert.equal(await status('POST', 'evil.example:' + port), 403);
  assert.equal(await status('GET', `localhost:${port}`), 200);
});

test('doc history API + stale flag: rev, versions, diff, bad sha, context/ excluded, unknown file (docs/09 §3)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-doc-'));
  const repo = path.join(tmp, 'repo');
  const work = path.join(repo, '.agent-work', 'ABC-101');
  ensureRepo(work);
  const write = (f: string, text: string) => fs.writeFileSync(path.join(work, f), text);
  write('analysis.md', '# analysis v1\n');
  const a1 = commitAll(work, 'manual edits');
  write('design.md', `<!-- based-on: analysis.md@${a1} -->\n# design v1\n`);
  const d1 = commitAll(work, 'run 1 · design · needs-human');
  write('analysis.md', '# analysis v2\n');
  commitAll(work, 'manual edits');

  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, JSON.stringify({ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'move', column: 'doing', cwd: repo }) + '\n');
  const { base, card } = await startMock(t, events, { WORK_MONITOR_CONTEXT_DIR: path.join(tmp, 'context') });
  const get = async (p: string) => {
    const res = await fetch(base + p);
    return [res.status, await res.text()] as const;
  };
  const waitFor = async (check: (c: any) => any) => {
    for (let i = 0; i < 100; i++) {
      const c = await card('ABC-101');
      const out = check(c);
      if (out) return out;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail('condition not met');
  };

  // The doc chip carries the stale reason: design.md is based on analysis v1, the newest analysis commit is v2.
  await waitFor((c: any) => c && c.docs.some((d: any) => d.file === 'design.md'));
  let c = await card('ABC-101');
  assert.equal(c.docs.find((d: any) => d.file === 'design.md').stale, 'dựa trên analysis.md cũ');
  assert.equal(c.docs.find((d: any) => d.file === 'analysis.md').stale, undefined, 'no based-on line -> no flag');

  // One old revision of an agent doc.
  assert.deepEqual(await get(`/api/doc?key=ABC-101&file=design.md&rev=${d1}`), [200, '<!-- based-on: analysis.md@' + a1 + ' -->\n# design v1\n']);
  assert.equal((await get('/api/doc?key=ABC-101&file=design.md&rev=not-a-sha'))[0], 400, 'bad sha');
  assert.equal((await get(`/api/doc?key=ABC-101&file=design.md&rev=${'0'.repeat(40)}`))[0], 404, 'unknown commit');
  assert.equal((await get(`/api/doc?key=ABC-101&file=nope.md&rev=${d1}`))[0], 404, 'unknown file');

  // Version list, newest first, n from the oldest; skip pages.
  const [vc, vtext] = await get('/api/doc/versions?key=ABC-101&file=design.md');
  assert.equal(vc, 200);
  const versions = JSON.parse(vtext);
  assert.deepEqual(versions.map(({ sha, n, message }: any) => ({ sha, n, message })), [{ sha: d1, n: 1, message: 'run 1 · design · needs-human' }]);
  assert.ok(versions[0].at, 'commit date');
  assert.deepEqual(JSON.parse((await get('/api/doc/versions?key=ABC-101&file=design.md&skip=1'))[1]), []);
  assert.equal((await get('/api/doc/versions?key=ABC-101&file=nope.md'))[0], 404, 'unknown file');

  // Unified patch between two versions.
  const [dc, patch] = await get(`/api/doc/diff?key=ABC-101&file=design.md&from=${a1}&to=${d1}`);
  assert.equal(dc, 200);
  assert.match(patch, /^\+<!-- based-on: analysis\.md@/m);
  for (const q of [`from=not-a-sha&to=${d1}`, `from=${a1}&to=not-a-sha`, `from=${a1}`]) {
    assert.equal((await get(`/api/doc/diff?key=ABC-101&file=design.md&${q}`))[0], 400, q);
  }
  assert.equal((await get(`/api/doc/diff?key=ABC-101&file=nope.md&from=${a1}&to=${d1}`))[0], 404, 'unknown file');
  // A well-formed sha that is not in the history: 404 with the reason, never git's stderr.
  const [uc, ubody] = await get(`/api/doc/diff?key=ABC-101&file=design.md&from=${a1}&to=${'0'.repeat(40)}`);
  assert.equal(uc, 404);
  assert.deepEqual(JSON.parse(ubody), { ok: false, reason: 'Không có phiên bản này' });

  // context/ has its own cache and no history: 400 on every versioned route.
  const ctx = await waitFor((x: any) => x && x.docs.some((d: any) => d.file === 'context/jira.md'));
  assert.ok(ctx);
  for (const p of [
    `/api/doc?key=ABC-101&file=context/jira.md&rev=${d1}`,
    '/api/doc/versions?key=ABC-101&file=context/jira.md',
    `/api/doc/diff?key=ABC-101&file=context/jira.md&from=${a1}&to=${d1}`,
  ]) {
    assert.equal((await get(p))[0], 400, p);
  }
  c = await card('ABC-101');
  assert.equal(c.docs.find((d: any) => d.file === 'context/jira.md').stale, undefined, 'context docs carry no stale flag');
});

test('doc decisions: questions of the [!IMPORTANT] alert, saved answers, validation (docs/14 §7 B)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-dec-'));
  const repo = path.join(tmp, 'repo');
  const work = path.join(repo, '.agent-work', 'ABC-101');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'analysis.md'), '# Phân tích\n\n> [!IMPORTANT]\n> - Q1 có dùng cache không?\n> - Q2 có cần đăng nhập?\n');
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, JSON.stringify({ ts: '2026-12-07T10:00:00Z', task: 'ABC-101', event: 'move', column: 'doing', cwd: repo }) + '\n');
  const { base, post, card } = await startMock(t, events);
  const listed = async () => (await card('ABC-101'))?.docs.some((d: any) => d.file === 'analysis.md');
  for (let i = 0; i < 100 && !(await listed()); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(await listed(), 'analysis.md is listed');

  const get = async (file: string) => {
    const res = await fetch(`${base}/api/doc/decisions?key=ABC-101&file=${encodeURIComponent(file)}`);
    return [res.status, await res.json()] as const;
  };
  const [code, body] = await get('analysis.md');
  assert.equal(code, 200);
  assert.deepEqual(body.questions, [{ id: 'q1', text: 'Q1 có dùng cache không?' }, { id: 'q2', text: 'Q2 có cần đăng nhập?' }]);
  assert.deepEqual(body.decisions, {});
  assert.equal((await get('../secret.md'))[0], 404, 'not a listed doc');
  assert.equal((await get('context/jira.md'))[0], 404, 'context/ has no answers');

  const decide = (answer: Record<string, unknown>) => post('/api/doc/decision', { key: 'ABC-101', file: 'analysis.md', ...answer });
  const [keep] = await decide({ id: 'q1', choice: 'keep', note: '' });
  assert.equal(keep, 200);
  const [change, changed] = await decide({ id: 'q2', choice: 'change', note: '  Có, qua SSO  ' });
  assert.equal(change, 200);
  assert.equal(changed.decisions.q2.note, 'Có, qua SSO', 'note trimmed');
  assert.equal(changed.decisions.q2.question, 'Q2 có cần đăng nhập?');
  assert.match(changed.decisions.q2.at, /^\d{4}-/);

  assert.equal((await decide({ id: 'q1', choice: 'change', note: ' ' }))[0], 400, 'change needs a note');
  assert.equal((await decide({ id: 'q1', choice: 'maybe', note: '' }))[0], 400, 'unknown choice');
  assert.equal((await decide({ id: 'q9', choice: 'keep', note: '' }))[0], 400, 'not a question of this doc');
  assert.equal((await decide({ id: 'q1', choice: 'keep', note: 'x'.repeat(2001) }))[0], 400, 'note over 2000 characters');
  assert.equal((await post('/api/doc/decision', { key: 'ABC-101', file: 'nope.md', id: 'q1', choice: 'keep', note: '' }))[0], 404, 'not listed');

  const [, after] = await get('analysis.md');
  assert.equal(after.decisions.q1.choice, 'keep');
  assert.equal(after.decisions.q2.choice, 'change');
  assert.equal(JSON.parse(fs.readFileSync(path.join(work, 'decisions.json'), 'utf8'))['analysis.md'].q2.note, 'Có, qua SSO');
});

test('time: card.analyzed, badges, capacity and POST /api/days-off (WM-19)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, '.agent-work', 'ABC-101'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.agent-work', 'ABC-101', 'analysis.md'), 'analysis');
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, JSON.stringify({ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'move', column: 'doing', cwd: repo }) + '\n');

  const port = await freePort();
  const env = { ...process.env, WORK_MONITOR_PORT: String(port), WORK_MONITOR_EVENTS: events, WORK_MONITOR_CONTEXT_DIR: CONTEXT_DIR, TRACKER: 'mock', RUNNER_REPO: '' };
  const child = spawn(process.execPath, [...NODE_FLAGS, SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  const getState = async () => jsonOf(await fetch(`${base}/api/state`));
  let state = await waitForServer(base, child);

  const card = (key: any) => state.cards.find((c: any) => c.key === key);
  assert.equal(card('ABC-101').analyzed, true);
  assert.equal(card('ABC-102').analyzed, false);
  assert.equal(card('ABC-104').time, null, 'Done card has no badge');
  assert.ok(card('ABC-101').time, 'card with OE has a badge');
  for (const k of ['week', 'hours', 'warnings']) assert.ok(k in state.capacity, k);

  const token = /const TOKEN = '([0-9a-f]+)'/.exec(await (await fetch(base + '/legacy')).text())![1]!;
  // http.request: sets Origin by hand, like the page's own origin.
  const post = (body: any, headers: Record<string, string> = {}) => new Promise<[number, any]>((resolve, reject) => {
    const data = JSON.stringify(body);
    http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/days-off', headers: { 'Content-Type': 'application/json', Origin: base, 'Content-Length': Buffer.byteLength(data), ...headers } }, (res) => {
      let text = '';
      res.on('data', (c: any) => { text += c; });
      res.on('end', () => resolve([res.statusCode as number, JSON.parse(text)]));
    }).on('error', reject).end(data);
  });
  const monday = state.capacity.week;
  assert.equal((await post({ days: [monday] }))[0], 403, 'no token');
  const bad = await post({ days: ['2020-01-01'] }, { 'X-WM-Token': token });
  assert.equal(bad[0], 400);
  assert.match(bad[1].reason, /Ngày nghỉ không hợp lệ/);
  assert.equal((await post(null, { 'X-WM-Token': token }))[0], 400, 'null body → clean 400');

  assert.deepEqual(await post({ days: [monday] }, { 'X-WM-Token': token }), [200, { ok: true }]);
  state = await getState();
  assert.deepEqual(state.capacity.daysOff, [monday]);
  assert.equal(state.capacity.hours, 22.4);
  assert.deepEqual(await post({ days: [] }, { 'X-WM-Token': token }), [200, { ok: true }]);
  state = await getState();
  assert.deepEqual(state.capacity.daysOff, []);
});

// WM-20 helpers: spawn a mock-Jira server (never the real Jira), wait for it, read the page token.
async function startMock(t: TestContext, events: string, extra: Record<string, string> = {}) {
  const port = await freePort();
  const env = { ...process.env, WORK_MONITOR_PORT: String(port), WORK_MONITOR_EVENTS: events, WORK_MONITOR_CONTEXT_DIR: CONTEXT_DIR, TRACKER: 'mock', JIRA_MOCK_FILE: '', RUNNER_REPO: '', ...extra };
  const child = spawn(process.execPath, [...NODE_FLAGS, SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  const state = await waitForServer(base, child);
  const html = await (await fetch(base + '/legacy')).text();
  const token = /const TOKEN = '([0-9a-f]+)'/.exec(html)![1]!;
  const post = (p: string, body: any, headers: Record<string, string> = { 'X-WM-Token': token }) => new Promise<[number, any]>((resolve, reject) => {
    const data = JSON.stringify(body);
    http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { 'Content-Type': 'application/json', Origin: base, 'Content-Length': Buffer.byteLength(data), ...headers } }, (res) => {
      let text = '';
      res.on('data', (c: any) => { text += c; });
      res.on('end', () => resolve([res.statusCode as number, JSON.parse(text)]));
    }).on('error', reject).end(data);
  });
  const card = async (key: any) => (await jsonOf(await fetch(`${base}/api/state`))).cards.find((c: any) => c.key === key);
  return { base, html, post, card };
}

// shortcut: these date cases can flake if the run crosses midnight.
test('log work: guard, validation, mock log, event, draft, page injection (WM-20)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, '');
  const { base, html, post, card } = await startMock(t, events);

  assert.match(html, /function stepEnded/);
  assert.match(html, /function shouldPrompt/);
  assert.ok(!html.includes('/*__WM_PROMPT__*/'), 'placeholder replaced');

  const today = localDate(new Date());
  const shift = (day: string, n: number) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return localDate(d); };
  const tomorrow = shift(today, 1);
  const beforeMonday = shift(logDates(today)[0] as string, -1);
  const ok = { key: 'ABC-105', date: today, hours: 1.5, remaining: 2, comment: 'x' };

  assert.equal((await post('/api/worklog', ok, {}))[0], 403, 'no token');
  for (const [name, body] of [
    ['bad key', { ...ok, key: 'abc' }], ['not a card', { ...ok, key: 'ZZZ-1' }],
    ['hours 0', { ...ok, hours: 0 }], ['hours 13', { ...ok, hours: 13 }], ['hours string', { ...ok, hours: '1' }],
    ['tomorrow', { ...ok, date: tomorrow }], ['Monday − 1', { ...ok, date: beforeMonday }],
    ['remaining −1', { ...ok, remaining: -1 }], ['remaining 1000', { ...ok, remaining: 1000 }],
    ['comment not a string', { ...ok, comment: 5 }], ['comment > 4000', { ...ok, comment: 'x'.repeat(4001) }],
    ['null body', null],
  ] as [string, unknown][]) {
    const [code, out] = await post('/api/worklog', body);
    assert.equal(code, 400, name);
    assert.equal(out.ok, false, name);
    assert.ok(out.reason, name);
  }
  assert.equal(fs.readFileSync(events, 'utf8'), '', 'no event for a rejected log');

  assert.deepEqual(await post('/api/worklog', ok), [200, { ok: true }]);
  let c = await card('ABC-105');
  assert.deepEqual([c.logged, c.remaining], [1.5, 2], 'adjustEstimate=new');
  const lines = fs.readFileSync(events, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map(({ source, event, task, date, minutes }) => ({ source, event, task, date, minutes })), [{ source: 'board', event: 'worklog', task: 'ABC-105', date: today, minutes: 90 }]);
  assert.equal(lines[0].outboxId, undefined, 'a direct adapter write queues nothing → no outbox id');
  assert.match(lines[0].marker, /^wm:[0-9a-f]{8}$/, 'the event carries the worklog marker (J3)');
  assert.deepEqual([lines[0].remainingMinutes, lines[0].reason], [120, 'x'], 'remaining set above the auto value → raise reason kept (WM-21)');

  const { remaining, ...noRemaining } = ok;
  assert.deepEqual(await post('/api/worklog', { ...noRemaining, hours: 0.5 }), [200, { ok: true }], 'no remaining key → auto');
  c = await card('ABC-105');
  assert.deepEqual([c.logged, c.remaining], [2, 1.5]);
  assert.deepEqual(await post('/api/worklog', { ...ok, hours: 0.25, remaining: '', comment: undefined }), [200, { ok: true }], "remaining '' → auto");

  assert.deepEqual(await post('/api/worklog', { ...ok, hours: 0.25, remaining: 1, comment: 'lower' }), [200, { ok: true }]);
  const last = JSON.parse(fs.readFileSync(events, 'utf8').trim().split('\n').pop() as string);
  assert.deepEqual([last.remainingMinutes, last.reason], [60, undefined], 'remaining set to the auto value or lower → no reason');
  const report = await (await fetch(`${base}/api/report`)).text();
  assert.match(report, /^Báo cáo estimate/);
  // J6: ABC-117 (Analyze) is ABC-105's only phase sub-task, so the report uses its numbers; the logs above went to the parent.
  assert.match(report, /- ABC-105 .*OE 1h · đã log 0h · còn 1h/);
  assert.doesNotMatch(report, /- ABC-105 .*đã log 2\.5h/);
  assert.match(report, new RegExp(`· ${today}: tăng remaining lên 2h — x`));
  assert.doesNotMatch(report, /lower/);

  const draft = await jsonOf(await fetch(`${base}/api/worklog-draft?key=ABC-105`));
  assert.equal(draft.ok, true);
  assert.deepEqual(draft.dates, logDates(today));
  assert.equal(draft.date, today);
  assert.equal(typeof draft.hours, 'number');
  assert.equal(draft.oe, 8);
  for (const q of ['key=abc', 'key=ZZZ-1', `key=ABC-105&date=${tomorrow}`, `key=ABC-105&date=${beforeMonday}`]) {
    const res = await fetch(`${base}/api/worklog-draft?${q}`);
    assert.equal(res.status, 400, q);
    assert.ok((await jsonOf(res)).reason, q);
  }
  assert.equal((await card('ABC-104')).time, null, 'logged Done card has no badge');
  // A direct adapter has no outbox: its failures cannot be retried or dismissed.
  assert.equal((await post('/api/outbox/retry', { id: 'no-such-id' }))[0], 404);
  assert.equal((await post('/api/outbox/dismiss', { id: 'no-such-id' }))[0], 404);
});

test('log work: the Jira write succeeded but the event cannot be written → 200 + warning (WM-20)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events-dir');
  fs.mkdirSync(events); // readEvents → [], appendEvent throws
  const { post, card } = await startMock(t, events);
  const [code, out] = await post('/api/worklog', { key: 'ABC-105', date: localDate(new Date()), hours: 1 });
  assert.equal(code, 200);
  assert.equal(out.ok, true);
  assert.match(out.warning, /nháp có thể bị trùng/);
  assert.equal((await card('ABC-105')).logged, 1, 'the log still reached the (mock) Jira');
});

test('log work: targets = the card or its phase sub-tasks, default = current phase (Part B)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, '');
  const { base, post, card } = await startMock(t, events);
  const today = localDate(new Date());

  // ABC-101: Implement (ABC-109) is In Progress, so it is the current phase.
  const draft = await jsonOf(await fetch(`${base}/api/worklog-draft?key=ABC-101`));
  assert.equal(draft.target, 'ABC-109');
  assert.deepEqual(draft.targets.map((x: any) => x.key), ['ABC-101', 'ABC-106', 'ABC-108', 'ABC-109', 'ABC-114']);
  assert.equal(draft.targets[0].label, 'Task (cha)');
  const impl = draft.targets.find((x: any) => x.key === 'ABC-109');
  assert.deepEqual([impl.oe, impl.logged, impl.remaining], [4, 2, 2]);

  // A target sub-task: the adapter gets its key, the event keeps the parent as task and names the sub-task in issue.
  assert.deepEqual(await post('/api/worklog', { key: 'ABC-101', target: 'ABC-114', date: today, hours: 0.5 }), [200, { ok: true }]);
  let lines = fs.readFileSync(events, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map(({ task, issue, minutes }) => ({ task, issue, minutes })), [{ task: 'ABC-101', issue: 'ABC-114', minutes: 30 }]);
  const after = await card('ABC-101');
  assert.equal(after.phases.find((p: any) => p.key === 'ABC-114').logged, 0.5, 'the mock logged on the sub-task');
  assert.equal(after.logged, 6, 'the parent logged is unchanged');

  // The card itself: no issue field, the parent is logged.
  assert.deepEqual(await post('/api/worklog', { key: 'ABC-101', target: 'ABC-101', date: today, hours: 0.25 }), [200, { ok: true }]);
  // No target key: the parent card, as before.
  assert.deepEqual(await post('/api/worklog', { key: 'ABC-105', date: today, hours: 0.25 }), [200, { ok: true }]);
  lines = fs.readFileSync(events, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines[1].issue, undefined, 'target = card → no issue field');
  assert.equal(lines[2].task, 'ABC-105');
  assert.equal(lines[2].issue, undefined);

  // Not a phase sub-task of this card (ABC-102 belongs to another card, ABC-999 does not exist): 400, nothing written.
  for (const target of ['ABC-102', 'ABC-999', 'ABC-115', 42, '']) {
    const [code, out] = await post('/api/worklog', { key: 'ABC-101', target, date: today, hours: 0.25 });
    assert.equal(code, 400, String(target));
    assert.equal(out.reason, 'Sub-task không thuộc thẻ này', String(target));
  }
  assert.equal(fs.readFileSync(events, 'utf8').trim().split('\n').length, 3, 'no event for rejected targets');
});

test('runner on: cards carry resumable action ids from sessions.json', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  const work = path.join(repo, '.agent-work', 'ABC-101');
  fs.mkdirSync(work, { recursive: true });
  const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  fs.writeFileSync(path.join(work, 'sessions.json'), JSON.stringify({ analyze: { harness: 'claude', id }, review: { harness: 'claude', id } }));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, JSON.stringify({ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'move', column: 'doing', cwd: repo }) + '\n');

  const port = await freePort();
  // Harness pinned: a shell with RUNNER_HARNESS=gemini (company laptop) must not change the result.
  const env = { ...process.env, WORK_MONITOR_PORT: String(port), WORK_MONITOR_EVENTS: events, WORK_MONITOR_CONTEXT_DIR: CONTEXT_DIR, TRACKER: 'mock', RUNNER_REPO: repo, RUNNER_HARNESS: 'claude', RUNNER_REVIEW_HARNESS: '' };
  const child = spawn(process.execPath, [...NODE_FLAGS, SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const state = await waitForServer(`http://127.0.0.1:${port}`, child);
  assert.equal(state.runner.enabled, true);
  assert.deepEqual(state.cards.find((c: any) => c.key === 'ABC-101').resumable, ['analyze']);
});

test('startup: an unknown RUNNER_HARNESS exits 1 with one line naming the value and the valid names', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const env = {
    ...process.env,
    WORK_MONITOR_WEB_DIST: path.join(import.meta.dirname, '..', '..', 'web', 'dist'), // skips the startup build
    WORK_MONITOR_EVENTS: path.join(tmp, 'events.jsonl'),
    WORK_MONITOR_CONTEXT_DIR: CONTEXT_DIR,
    TRACKER: 'mock',
    RUNNER_REPO: tmp,
    RUNNER_HARNESS: 'nope',
    RUNNER_REVIEW_HARNESS: '',
  };
  const r = spawnSync(process.execPath, [...NODE_FLAGS, SERVER], { env, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr.trim(), /^RUNNER_HARNESS không hợp lệ: nope \(claude \| gemini \| codex \| opencode\)$/);
});

test('vendor: only the listed diff2html files are served (WM-25)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const { base } = await startMock(t, path.join(tmp, 'events.jsonl'));
  const js = await fetch(base + '/vendor/diff2html.min.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type') ?? '', /javascript/);
  assert.match(await js.text(), /Diff2Html/);
  assert.equal((await fetch(base + '/vendor/diff2html.min.css')).status, 200);
  for (const p of ['/vendor/diff2html.LICENSE.md', '/vendor/../server.js', '/vendor/%2e%2e/server.js', '/vendor/__proto__']) {
    assert.equal((await fetch(base + p)).status, 404, p);
  }
});

test('skill editor: GET/POST /api/skill on a temp copy of one skill (never the real skills dir)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-skill-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]); // the runner's board reads worktrees from RUNNER_REPO
  const skills = path.join(tmp, 'skills', 'plan-writer');
  fs.mkdirSync(skills, { recursive: true });
  const file = path.join(skills, 'SKILL.md');
  fs.copyFileSync(path.join(import.meta.dirname, '..', '..', '..', '.agents', 'skills', 'plan-writer', 'SKILL.md'), file);
  const events = path.join(tmp, 'events.jsonl');
  const env = { ...process.env, WORK_MONITOR_PORT: String(await freePort()), WORK_MONITOR_EVENTS: events, WORK_MONITOR_CONTEXT_DIR: CONTEXT_DIR, TRACKER: 'mock', RUNNER_REPO: repo, RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json') };
  const port = env.WORK_MONITOR_PORT;
  const child = spawn(process.execPath, [...NODE_FLAGS, SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  const state = await waitForServer(base, child);
  const token = /const TOKEN = '([0-9a-f]+)'/.exec(await (await fetch(base + '/legacy')).text())![1]!;
  const post = (body: any) => fetch(`${base}/api/skill`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-WM-Token': token }, body: JSON.stringify(body) });

  const got = await jsonOf(await fetch(`${base}/api/skill?name=plan-writer`));
  assert.equal(got.ok, true);
  assert.equal(got.name, 'plan-writer');
  assert.ok(got.sections.some((s: any) => s.locked), 'Report status is locked');
  assert.equal(fs.existsSync(path.join(tmp, 'skills', 'code-reviewer')), false);
  assert.equal((await fetch(`${base}/api/skill?name=..%2Fplan-writer`)).status, 404, 'traversal name');
  assert.equal((await fetch(`${base}/api/skill?name=nope`)).status, 404, 'unknown name');

  const before = fs.readFileSync(file, 'utf8');
  const edit = { name: 'plan-writer', version: got.version, description: 'Edited: from the test', preamble: got.preamble, sections: got.sections.map((s: any) => ({ heading: s.heading, body: s.body })) };
  const ok = await post(edit);
  assert.equal(ok.status, 200);
  const saved = await jsonOf(ok);
  assert.equal(saved.ok, true);
  assert.notEqual(saved.version, got.version);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^description: "Edited: from the test"\r?$/m);
  const noDesc = (s: any) => s.replace(/^description:.*$/m, '');
  assert.equal(noDesc(text), noDesc(before), 'only the description changed');
  assert.equal(text.includes('\r\n'), before.includes('\r\n'), 'EOL kept');

  const stale = await post(edit);
  assert.equal(stale.status, 409);
  assert.equal((await post({ ...edit, name: 'nope' })).status, 404);
  assert.equal((await fetch(`${base}/api/skill?name=plan-writer`)).status, 200);
});

// WM-26: a local fake of the Jira REST endpoints the board reads and transitions (never the real Jira).
async function fakeJira(t: TestContext, { failKey = null }: { failKey?: string | null } = {}) {
  const posted: { key: string; body: any }[] = [];
  const issue = (key: string, summary: string, cat: string, parent?: string) => ({ key, fields: { summary, issuetype: { subtask: !!parent }, status: { statusCategory: { key: cat } }, ...(parent && { parent: { key: parent } }) } });
  const issues = [issue('ABC-101', 'Task login', 'indeterminate'), issue('ABC-109', 'Implement login', 'indeterminate', 'ABC-101'), issue('ABC-114', 'Self test login', 'new', 'ABC-101')];
  const srv = http.createServer((req, res) => {
    const json = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    const u = new URL(req.url ?? '/', 'http://x');
    if (u.pathname === '/rest/agile/1.0/board/1/sprint') return json(200, { values: [{ id: 7, name: 'Sprint T' }] });
    if (u.pathname === '/rest/agile/1.0/sprint/7/issue') return json(200, { total: issues.length, issues });
    if (u.pathname === '/rest/api/3/search/jql') return json(200, { issues: [], isLast: true });
    if (u.pathname === '/rest/api/3/myself') return json(200, { accountId: 'me' });
    if (/^\/rest\/api\/3\/issue\/[^/]+\/worklog$/.test(u.pathname)) return json(200, { worklogs: [], total: 0 });
    const m = /^\/rest\/api\/3\/issue\/([^/]+)\/transitions$/.exec(u.pathname);
    if (m && req.method === 'GET') return json(200, { transitions: [{ id: '21', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } }, { id: '31', to: { name: 'Done', statusCategory: { key: 'done' } } }] });
    if (m && req.method === 'POST') {
      const key = decodeURIComponent(m[1] ?? '');
      let data = '';
      req.on('data', (c: any) => { data += c; });
      req.on('end', () => {
        posted.push({ key, body: JSON.parse(data) });
        if (key === failKey) return json(500, { errorMessages: ['boom'] });
        const it = issues.find((i: any) => i.key === key);
        if (it) it.fields.status.statusCategory.key = JSON.parse(data).transition.id === '31' ? 'done' : 'indeterminate';
        res.writeHead(204);
        res.end();
      });
      return;
    }
    json(404, {});
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  t.after(() => srv.close());
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, posted };
}

// A phase-stop event on ABC-101 (P10 = Self test): proposals = Implement -> Done, Self test -> In Progress.
const SELFTEST_STOP = (task: any) => JSON.stringify({ ts: '2026-11-29T10:00:00Z', task, event: 'stop', status: { status: 'needs-human', step: 'P10', next: 'x' } }) + '\n';

test('transition: proposals on the card, POST /api/transition validation, mock apply, event (WM-26)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, SELFTEST_STOP('ABC-101'));
  const { post, card } = await startMock(t, events);

  const c0 = await card('ABC-101');
  assert.deepEqual(c0.proposals, [
    { issue: 'ABC-109', label: 'Implement', to: 'done' },
    { issue: 'ABC-114', label: 'Self test', to: 'indeterminate' },
  ]);
  assert.deepEqual((await card('ABC-102')).proposals, [{ issue: 'ABC-102', label: 'Task (cha)', to: 'indeterminate' }],
    'no step event, but Design is In Progress on Jira: the parent (To Do) is proposed In Progress');

  assert.equal((await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'done' }] }, {}))[0], 403, 'no token');
  const bad = [
    ['bad key', { key: 'abc', items: [{ issue: 'ABC-109', to: 'done' }] }, /Mã task/],
    ['not a card', { key: 'ZZZ-1', items: [{ issue: 'ABC-109', to: 'done' }] }, /Không có thẻ/],
    ['no items', { key: 'ABC-101', items: [] }, /1 đến 10/],
    ['11 items', { key: 'ABC-101', items: Array.from({ length: 11 }, () => ({ issue: 'ABC-109', to: 'done' })) }, /1 đến 10/],
    ['issue of another card', { key: 'ABC-101', items: [{ issue: 'ABC-116', to: 'done' }] }, /Sub-task không thuộc thẻ/],
    ['the parent of another card', { key: 'ABC-101', items: [{ issue: 'ABC-102', to: 'done' }] }, /Sub-task không thuộc thẻ/],
    ['to new', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'new' }] }, /Trạng thái đích/],
    ['to string', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 5 }] }, /Trạng thái đích/],
    ['null body', null, /Mã task/],
  ];
  for (const [name, body, reason] of bad as [string, unknown, RegExp][]) {
    const [code, out] = await post('/api/transition', body);
    assert.equal(code, 400, name);
    assert.equal(out.ok, false, name);
    assert.match(out.reason, reason, name);
  }
  assert.equal(fs.readFileSync(events, 'utf8').trim().split('\n').length, 1, 'no event for rejected requests');

  const [code, out] = await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'done' }] });
  assert.deepEqual([code, out], [200, { ok: true, results: [{ issue: 'ABC-109', ok: true }], queued: false }]);
  let c = await card('ABC-101');
  for (let i = 0; i < 30 && c.phases.find((p: any) => p.key === 'ABC-109').statusCategory !== 'done'; i++) {
    await new Promise((r) => setTimeout(r, 100));
    c = await card('ABC-101');
  }
  assert.equal(c.phases.find((p: any) => p.key === 'ABC-109').statusCategory, 'done', 'the mock applied it');
  assert.equal(c.phases.find((p: any) => p.key === 'ABC-114').statusCategory, 'new', 'the other sub-task is untouched');
  const lines = fs.readFileSync(events, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const tr = lines.filter((l) => l.event === 'transition');
  assert.deepEqual(tr.map(({ source, task, issue, to }) => ({ source, task, issue, to })), [{ source: 'board', task: 'ABC-101', issue: 'ABC-109', to: 'done' }]);
  assert.equal(c.column, 'you', 'a transition does not move the card');
});

test('wait: POST /api/wait sets and clears the flag, validates the body and the key', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, '');
  const { post, card } = await startMock(t, events);
  const waitingCard = async (reason: string | null) => {
    for (let i = 0; i < 30; i++) {
      const c = await card('ABC-101');
      if ((c.waiting?.reason ?? null) === reason) return c;
      await new Promise((r) => setTimeout(r, 50));
    }
    return card('ABC-101');
  };

  assert.equal((await post('/api/wait', { key: 'ABC-101', on: true }, {}))[0], 403, 'no token');
  assert.deepEqual(await post('/api/wait', { key: 'ABC-101', on: true, reason: '  Chờ BA  ' }), [200, { ok: true }]);
  let c = await waitingCard('Chờ BA');
  assert.equal(c.column, 'doing', 'from doing it stays');
  assert.equal(c.waiting?.reason, 'Chờ BA');
  assert.ok(c.waiting?.since, 'since is the event time');
  const lines = () => fs.readFileSync(events, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const { ts: _waitTs, ...waitLine } = lines().at(-1);
  assert.deepEqual(waitLine, { source: 'board', event: 'wait', task: 'ABC-101', on: true, reason: 'Chờ BA' });

  assert.deepEqual(await post('/api/wait', { key: 'ABC-101', on: false }), [200, { ok: true }]);
  c = await waitingCard(null);
  assert.equal(c.waiting, null);
  assert.deepEqual([c.column], ['doing'], 'wait off keeps the column');
  const { ts: _offTs, ...offLine } = lines().at(-1);
  assert.deepEqual(offLine, { source: 'board', event: 'wait', task: 'ABC-101', on: false });

  assert.deepEqual(await post('/api/wait', { key: 'ABC-101', on: true }), [200, { ok: true }]);
  c = await waitingCard('Chờ người khác');
  assert.equal(c.waiting?.reason, 'Chờ người khác', 'no reason -> the default one');

  const before = lines().length;
  for (const [name, body] of [
    ['null body', null],
    ['no on', { key: 'ABC-101' }],
    ['on string', { key: 'ABC-101', on: 'yes' }],
    ['reason 121', { key: 'ABC-101', on: true, reason: 'x'.repeat(121) }],
  ] as [string, unknown][]) {
    const [code, out] = await post('/api/wait', body);
    assert.equal(code, 400, name);
    assert.equal(out.ok, false, name);
    assert.ok(out.reason, name);
  }
  assert.equal(lines().length, before, 'no event for a rejected body');
  assert.deepEqual(await post('/api/wait', { key: 'ZZZ-1', on: true }), [404, { ok: false, reason: 'Không có thẻ ZZZ-1' }]);
  assert.equal(lines().length, before, 'no event for an unknown key');
});

test('review cards: only the review action, PR branch checks, transition on the review and its parent', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  const sprint = path.join(tmp, 'sprint.json');
  const issue = (key: string, summary: string, extra = {}) => ({ key, summary, subtask: false, statusCategory: 'indeterminate', ...extra });
  fs.writeFileSync(sprint, JSON.stringify({
    sprint: { name: 'Sprint review', start: '2026-11-30T00:00:00Z', end: '2026-12-06T23:59:59Z' },
    issues: [
      issue('ABC-200', 'Review Bộ lọc'),
      issue('ABC-201', 'Review implementation Bộ lọc', { subtask: true, parentKey: 'ABC-200', description: '*What needs to be done:* Review bộ lọc.\n*Why it must be done:* Kiểm tra trước khi merge.\n*PR:* https://github.com/acme/app/pull/7' }),
      issue('ABC-202', 'Bộ lọc đơn hàng'),
    ],
  }));
  const events = path.join(tmp, 'events.jsonl');
  const { post, card } = await startMock(t, events, { JIRA_MOCK_FILE: sprint, RUNNER_REPO: repo, RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json') });

  assert.deepEqual((await card('ABC-202')).actions, Object.keys(ACTIONS));
  const review = await card('ABC-201');
  assert.equal(review.type, 'review');
  assert.deepEqual(review.actions, ['review']);

  const [wrongAction, wrongOut] = await post('/api/run', { key: 'ABC-201', action: 'implement' });
  assert.equal(wrongAction, 400);
  assert.match(wrongOut.reason, /không chạy được hành động implement/);
  for (const branch of [undefined, '', '-x', 'a..b']) {
    const [code, out] = await post('/api/run', { key: 'ABC-201', action: 'review', branch });
    assert.equal(code, 400, String(branch));
    assert.match(out.reason, /Nhánh PR không hợp lệ/, String(branch));
  }

  const [code, out] = await post('/api/transition', { key: 'ABC-201', items: [{ issue: 'ABC-202', to: 'done' }] });
  assert.deepEqual([code, out.ok], [400, false], 'another card is refused');
  assert.match(out.reason, /Sub-task không thuộc thẻ/);
  const [parentCode, parentOut] = await post('/api/transition', { key: 'ABC-201', items: [{ issue: 'ABC-200', to: 'indeterminate' }, { issue: 'ABC-201', to: 'done' }] });
  assert.deepEqual([parentCode, parentOut.ok], [200, true], 'the review and its parent are accepted');
});

test('run: a review card with a block description field is refused before start() touches git', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, '');
  const { post, card } = await startMock(t, events, { RUNNER_REPO: repo, RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json') });

  const review = await card('ABC-118');
  assert.deepEqual(review.missing[0].items, [{ field: 'pr', level: 'block', reason: 'Thiếu PR (link pull request)' }]);
  const [code, out] = await post('/api/run', { key: 'ABC-118', action: 'review' });
  assert.equal(code, 400);
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'Thiếu PR (link pull request) — điền vào ABC-118 trên Jira');
  assert.equal(fs.existsSync(path.join(repo, '.agent-work', 'ABC-118')), false, 'no worktree and no log');
});

test('run: a peer design review sends its Confluence link to the runner; a page it cannot fetch is a 400 reason', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  const sprint = path.join(tmp, 'sprint.json');
  const issue = (key: string, summary: string, extra = {}) => ({ key, summary, subtask: false, statusCategory: 'indeterminate', ...extra });
  fs.writeFileSync(sprint, JSON.stringify({
    sprint: { name: 'Sprint design', start: '2026-11-30T00:00:00Z', end: '2026-12-06T23:59:59Z' },
    issues: [
      issue('ABC-200', 'Review Bộ lọc'),
      issue('ABC-203', 'Review design Bộ lọc', { subtask: true, parentKey: 'ABC-200', description: '*What needs to be done:* Review thiết kế.\n*Why it must be done:* Kiểm tra trước khi làm.\n*Related documents:*\n- Design: https://acme.atlassian.net/wiki/spaces/FE/pages/102/Bo-loc' }),
    ],
  }));
  const events = path.join(tmp, 'events.jsonl');
  const { post, card } = await startMock(t, events, { ...docsScript(tmp), JIRA_MOCK_FILE: sprint, RUNNER_REPO: repo, RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json') });

  assert.equal((await card('ABC-203')).reviewKind, 'design');
  // The docs script refuses page 102: its error is the start() reason, and no run starts.
  const [code, out] = await post('/api/run', { key: 'ABC-203', action: 'review' });
  assert.equal(code, 400);
  assert.match(out.reason, /Không có quyền đọc/);
  assert.equal((await card('ABC-203')).running, false);
});

test('review cards: hasPatch marks a peer-review patch, /api/diff serves it, a failed fetch is a 400 reason', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  const sprint = path.join(tmp, 'sprint.json');
  const issue = (key: string, summary: string, extra = {}) => ({ key, summary, subtask: false, statusCategory: 'indeterminate', ...extra });
  fs.writeFileSync(sprint, JSON.stringify({
    sprint: { name: 'Sprint patch', start: '2026-11-30T00:00:00Z', end: '2026-12-06T23:59:59Z' },
    issues: [
      issue('ABC-200', 'Review Bộ lọc'),
      issue('ABC-201', 'Review implementation Bộ lọc', { subtask: true, parentKey: 'ABC-200', description: '*What needs to be done:* Review bộ lọc.\n*Why it must be done:* Kiểm tra trước khi merge.\n*PR:* https://github.com/acme/app/pull/7' }),
      issue('ABC-202', 'Bộ lọc đơn hàng'),
    ],
  }));
  const work = path.join(repo, '.agent-work', 'ABC-201');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'diff.patch'), 'diff --git a/src.js b/src.js\n--- a/src.js\n+++ b/src.js\n@@ -1 +1 @@\n-a\n+b\n');
  const events = path.join(tmp, 'events.jsonl');
  const { base, post, card } = await startMock(t, events, { JIRA_MOCK_FILE: sprint, RUNNER_REPO: repo, RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json') });

  assert.equal((await card('ABC-201')).hasPatch, true);
  assert.equal((await card('ABC-202')).hasPatch, false, 'a task card has no peer patch');
  const res = await fetch(`${base}/api/diff?key=ABC-201`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /^diff --git a\/src\.js b\/src\.js$/m);
  assert.match(text, /^\+b$/m);
  assert.equal((await fetch(`${base}/api/diff?key=ABC-202`)).status, 404, 'no worktree, no patch');

  // start() awaits the PR fetch: a missing branch rejects, the route answers 400 and no run starts.
  const [code, out] = await post('/api/run', { key: 'ABC-201', action: 'review', branch: 'feature/none' });
  assert.equal(code, 400);
  assert.equal(out.ok, false);
  assert.match(out.reason, /Không fetch được nhánh feature\/none từ origin/);
  assert.equal((await card('ABC-201')).running, false);
});

test('run route: peer review without implement Analyze warns and logs it', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-runwarn-'));
  const origin = path.join(tmp, 'remote.git');
  const repo = path.join(tmp, 'repo');
  execFileSync('git', ['init', '-q', '--bare', origin]);
  fs.mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  git('remote', 'add', 'origin', origin);
  git('push', '-q', '-u', 'origin', 'main');
  git('checkout', '-q', '-b', 'feature/ABC-201');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\nb\n');
  git('add', '.');
  git('commit', '-q', '-m', 'change');
  git('push', '-q', 'origin', 'feature/ABC-201');
  git('checkout', '-q', 'main');

  const reviewer = path.join(tmp, 'skills', 'reviewer');
  fs.mkdirSync(reviewer, { recursive: true });
  fs.copyFileSync(path.join(import.meta.dirname, '..', '..', '..', '.agents', 'skills', 'reviewer', 'SKILL.md'), path.join(reviewer, 'SKILL.md'));

  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude.cmd'), '@echo fake claude: run accepted\r\n@exit /b 0\r\n');
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\necho "fake claude: run accepted"\nexit 0\n', { mode: 0o755 });

  const sprint = path.join(tmp, 'sprint.json');
  const issue = (key: string, summary: string, extra = {}) => ({ key, summary, subtask: false, statusCategory: 'indeterminate', ...extra });
  fs.writeFileSync(sprint, JSON.stringify({
    sprint: { name: 'Sprint review', start: '2026-11-30T00:00:00Z', end: '2026-12-06T23:59:59Z' },
    issues: [
      issue('ABC-200', 'Review Bộ lọc', { links: [{ type: 'Relates', key: 'ABC-090' }] }),
      issue('ABC-201', 'Review implementation Bộ lọc', { subtask: true, parentKey: 'ABC-200', description: '*What needs to be done:* Review bộ lọc.\n*Why it must be done:* Kiểm tra trước khi merge.\n*PR:* https://github.com/acme/app/pull/7' }),
    ],
    related: [
      { key: 'ABC-090', summary: 'Bộ lọc đơn hàng', subtask: false, statusCategory: 'indeterminate' },
    ],
  }));

  const events = path.join(tmp, 'events.jsonl');
  const { post, card } = await startMock(t, events, {
    JIRA_MOCK_FILE: sprint, RUNNER_REPO: repo, RUNNER_WORKTREE_ROOT: path.join(tmp, 'wt'),
    RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json'),
    RUNNER_HARNESS: 'claude', RUNNER_REVIEW_HARNESS: 'claude', WORK_MONITOR_CONTEXT_DIR: path.join(tmp, 'context'),
    PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
  });
  let review = await card('ABC-201');
  for (let i = 0; i < 100 && !review; i++) {
    await new Promise((r) => setTimeout(r, 50));
    review = await card('ABC-201');
  }
  assert.ok(review, 'the review card appears');
  assert.equal(review.implementKey, 'ABC-090');
  assert.ok(review.flags?.some((f: any) => f.id === 'no-implement-context'), 'no-implement-context warning flag');

  const warning = '⚠ ABC-201 Review: thiếu Analyze của task implement ABC-090 — không có implement-task.md';
  const [code, out] = await post('/api/run', { key: 'ABC-201', action: 'review', branch: 'feature/ABC-201' });
  assert.equal(code, 200, JSON.stringify(out));
  assert.equal(out.ok, true);
  assert.deepEqual(out.warnings, [warning]);
  assert.ok(out.log, 'the response carries the run log path');
  let logText = '';
  for (let i = 0; i < 100; i++) {
    logText = fs.existsSync(out.log) ? fs.readFileSync(out.log, 'utf8') : '';
    if (logText.startsWith(`${warning}\n`)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(logText.startsWith(`${warning}\n`), `the run log starts with the warning; got: ${JSON.stringify(logText.slice(0, 200))}`);
});

// Review routes (docs/13 §5.1b): the server runs with CODE_HOST=gh and this fake gh on PATH. It answers the PR calls and
// logs every call with its stdin, so a test can count the POSTs.
const REVIEW_SHA = '1234567890abcdef1234567890abcdef12345678';
const REVIEW_PR_URL = 'https://github.com/acme/app/pull/7';
const REVIEW_PATCH = 'diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1,3 +1,3 @@\n line1\n-old\n+new\n line3\n';
const FAKE_GH_JS = `
const fs = require('node:fs');
const args = process.argv.slice(2);
const input = fs.readFileSync(0, 'utf8');
fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify({ args, input }) + '\\n');
const kind = args[0] === 'pr' ? args[1] : args[0];
const reply = {
  repo: JSON.stringify({ nameWithOwner: 'acme/app' }),
  view: JSON.stringify({ number: 7, title: 'Bộ lọc', headRefName: 'feature/ABC-201', baseRefName: 'main', url: '${REVIEW_PR_URL}', author: { login: 'alice' }, isDraft: false, headRefOid: process.env.FAKE_GH_HEAD }),
  diff: process.env.FAKE_GH_PATCH,
  api: args[1] === 'user' ? process.env.FAKE_GH_VIEWER
    : args.includes('--method') ? JSON.stringify({ html_url: '${REVIEW_PR_URL}#pullrequestreview-9' })
    : args[1].endsWith('/pulls/7/comments') ? process.env.FAKE_GH_PR_COMMENTS
    : '[]',
}[kind];
process.stdout.write(reply);
`;

test('review routes: suggestions are read, a wrong mark replaces itself, submit is dry-run first and POSTs once, a moved head is 409', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  const script = path.join(tmp, 'fake-gh.js');
  fs.writeFileSync(script, FAKE_GH_JS);
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nexec node "${script}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'gh.cmd'), `@node "${script}" %*\r\n@exit /b %ERRORLEVEL%\r\n`);
  const log = path.join(tmp, 'gh-calls.jsonl');
  const worktreeRoot = path.join(tmp, 'worktrees');
  const work = path.join(worktreeRoot, 'review-ABC-201', '.agent-work', 'ABC-201');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'reviewed-head'), `${REVIEW_SHA} ${REVIEW_PR_URL}\n`);
  fs.writeFileSync(path.join(work, 'suggested-comments.json'), JSON.stringify({
    event: 'REQUEST_CHANGES',
    summary: 'Two things.',
    comments: [
      { id: 'c1', path: 'src/a.js', line: 2, severity: 'Major', body: 'Use const' },
      { id: 'c2', path: 'src/a.js', line: 9, severity: 'Minor', body: 'Outside the diff' },
    ],
  }));
  const sprint = path.join(tmp, 'sprint.json');
  const issue = (key: string, summary: string, extra = {}) => ({ key, summary, subtask: false, statusCategory: 'indeterminate', ...extra });
  fs.writeFileSync(sprint, JSON.stringify({
    sprint: { name: 'Sprint review', start: '2026-11-30T00:00:00Z', end: '2026-12-06T23:59:59Z' },
    issues: [
      issue('ABC-200', 'Review Bộ lọc'),
      issue('ABC-201', 'Review implementation Bộ lọc', { subtask: true, parentKey: 'ABC-200', description: '*What needs to be done:* Review bộ lọc.\n*Why it must be done:* Kiểm tra trước khi merge.\n*PR:* https://github.com/acme/app/pull/7' }),
      issue('ABC-202', 'Bộ lọc đơn hàng'),
    ],
  }));
  const { base, post, card } = await startMock(t, path.join(tmp, 'events.jsonl'), {
    JIRA_MOCK_FILE: sprint, RUNNER_REPO: repo, RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json'),
    RUNNER_WORKTREE_ROOT: worktreeRoot, RUNNER_REVIEW_HARNESS: 'claude', CODE_HOST: 'gh',
    PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`, FAKE_GH_LOG: log, FAKE_GH_HEAD: REVIEW_SHA, FAKE_GH_PATCH: REVIEW_PATCH,
    FAKE_GH_VIEWER: 'dung', FAKE_GH_PR_COMMENTS: '[]',
  });
  const get = async (p: string) => { const res = await fetch(base + p); return [res.status, await res.json()] as const; };
  const calls = (): { args: string[]; input: string }[] => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

  assert.equal((await card('ABC-201')).hasComments, true);
  assert.equal((await card('ABC-202')).hasComments, false, 'a task card has no suggestions');
  assert.deepEqual((await get('/api/review/comments?key=ABC-201'))[1], { ok: true, hidden: true, count: 2, submitted: null }, 'blind until revealed');
  const [blindSubmit, blindOut] = await post('/api/review/submit', { key: 'ABC-201', event: 'COMMENT', summary: '', comments: [], dryRun: true });
  assert.equal(blindSubmit, 409);
  assert.match(blindOut.reason, /Mở kết quả AI/);
  assert.equal((await post('/api/review/reveal', { key: 'ABC-201' }))[0], 200);
  const [status, read] = await get('/api/review/comments?key=ABC-201');
  assert.equal(status, 200);
  assert.deepEqual([read.event, read.comments.length, read.wrong, read.submitted], ['REQUEST_CHANGES', 2, [], null]);
  assert.equal((await get('/api/review/comments?key=ABC-202'))[0], 404);

  assert.equal((await post('/api/review/wrong', { key: 'ABC-201', id: 'c2', reason: '   ' }))[0], 400, 'a blank reason is refused');
  const [noId, noIdOut] = await post('/api/review/wrong', { key: 'ABC-201', id: 'c9', reason: 'x' });
  assert.equal(noId, 400);
  assert.match(noIdOut.reason, /Không có comment c9/);
  assert.deepEqual((await post('/api/review/wrong', { key: 'ABC-201', id: 'c2', reason: 'Guarded by the caller' }))[0], 200);
  assert.equal((await post('/api/review/wrong', { key: 'ABC-201', id: 'c2', reason: 'Still guarded' }))[0], 200);
  const [, afterWrong] = await get('/api/review/comments?key=ABC-201');
  assert.deepEqual(afterWrong.wrong.map((w: { id: string; reason: string }) => [w.id, w.reason]), [['c2', 'Still guarded']], 'the same id replaces its entry');

  const review = {
    key: 'ABC-201',
    event: 'REQUEST_CHANGES',
    summary: 'Two things.',
    comments: [{ path: 'src/a.js', line: 2, body: 'Use const' }, { path: 'src/a.js', line: 9, body: 'Outside the diff' }],
  };
  const [approve, approveOut] = await post('/api/review/submit', { ...review, event: 'APPROVE' });
  assert.equal(approve, 400);
  assert.match(approveOut.reason, /Chỉ gửi Comment hoặc Request changes/);
  const [dry, dryOut] = await post('/api/review/submit', { ...review, dryRun: true });
  assert.equal(dry, 200);
  assert.deepEqual(dryOut.preview.comments, [{ path: 'src/a.js', line: 2, body: 'Use const' }]);
  assert.equal(dryOut.preview.moved, 1);
  assert.match(dryOut.preview.body, /_Drafted with AI \(claude\), reviewed and edited by the reviewer before posting\._$/);
  assert.equal(calls().some((c) => c.args.includes('--method')), false, 'a dry run sends nothing');

  const [sent, sentOut] = await post('/api/review/submit', review);
  assert.deepEqual([sent, sentOut.ok, sentOut.url, sentOut.inline, sentOut.moved], [200, true, `${REVIEW_PR_URL}#pullrequestreview-9`, 1, 1]);
  const posts = calls().filter((c) => c.args.includes('--method'));
  assert.equal(posts.length, 1, 'one click, one POST');
  assert.deepEqual(posts[0]?.args, ['api', 'repos/acme/app/pulls/7/reviews', '--method', 'POST', '--input', '-']);
  assert.deepEqual(JSON.parse(posts[0]?.input ?? '').comments, [{ path: 'src/a.js', line: 2, side: 'RIGHT', body: 'Use const' }]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(work, 'submitted-review.json'), 'utf8')).moved, 1);
  assert.equal((await get('/api/review/comments?key=ABC-201'))[1].submitted.inline, 1);

  const [again, againOut] = await post('/api/review/submit', review);
  assert.equal(again, 409);
  assert.match(againOut.reason, /đã được gửi/);
  assert.equal(calls().filter((c) => c.args.includes('--method')).length, 1, 'a second click in the same round sends nothing');

  fs.rmSync(path.join(work, 'submitted-review.json'));
  fs.writeFileSync(path.join(work, 'reviewed-head'), `${'0'.repeat(40)} ${REVIEW_PR_URL}\n`);
  const [moved, movedOut] = await post('/api/review/submit', review);
  assert.equal(moved, 409);
  assert.match(movedOut.reason, /PR có commit mới sau lần review/);
  assert.equal(calls().filter((c) => c.args.includes('--method')).length, 1, 'a moved head sends nothing');
});

// PR comments of the fake gh (GitHub's shape): the viewer's inline comments, another author's, and one from before the run.
const ghComment = (login: string, line: number, body: string, createdAt: string) => ({ user: { login }, path: 'src/a.js', line, body, created_at: createdAt });
const BLIND_PR_COMMENTS = JSON.stringify([
  ghComment('dung', 3, 'Use const, please', '2999-01-01T00:00:00Z'),
  ghComment('alice', 9, 'Not my comment', '2999-01-01T00:00:00Z'),
  ghComment('dung', 40, 'Missed this', '2999-01-01T00:00:00Z'),
  ghComment('dung', 9, 'Posted before the run', '2000-01-01T00:00:00Z'),
]);

// A PR review round of ABC-201 with two suggestions, not yet revealed. The fake gh is on PATH and answers the PR calls.
async function startReviewRound(t: TestContext, env: Record<string, string> = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  const script = path.join(tmp, 'fake-gh.js');
  fs.writeFileSync(script, FAKE_GH_JS);
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nexec node "${script}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'gh.cmd'), `@node "${script}" %*\r\n@exit /b %ERRORLEVEL%\r\n`);
  const worktreeRoot = path.join(tmp, 'worktrees');
  const work = path.join(worktreeRoot, 'review-ABC-201', '.agent-work', 'ABC-201');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'reviewed-head'), `${REVIEW_SHA} ${REVIEW_PR_URL}\n`);
  fs.writeFileSync(path.join(work, 'suggested-comments.json'), JSON.stringify({
    event: 'COMMENT',
    summary: 'Two things.',
    comments: [
      { id: 'c1', path: 'src/a.js', line: 2, severity: 'Major', body: 'Use const' },
      { id: 'c2', path: 'src/a.js', line: 9, severity: 'Minor', body: 'Outside the diff' },
    ],
  }));
  const sprint = path.join(tmp, 'sprint.json');
  const issue = (key: string, summary: string, extra = {}) => ({ key, summary, subtask: false, statusCategory: 'indeterminate', ...extra });
  fs.writeFileSync(sprint, JSON.stringify({
    sprint: { name: 'Sprint review', start: '2026-11-30T00:00:00Z', end: '2026-12-06T23:59:59Z' },
    issues: [
      issue('ABC-200', 'Review Bộ lọc'),
      issue('ABC-201', 'Review implementation Bộ lọc', { subtask: true, parentKey: 'ABC-200', description: '*What needs to be done:* Review bộ lọc.\n*Why it must be done:* Kiểm tra trước khi merge.\n*PR:* https://github.com/acme/app/pull/7' }),
      issue('ABC-202', 'Bộ lọc đơn hàng'),
    ],
  }));
  const events = path.join(tmp, 'events.jsonl');
  const mock = await startMock(t, events, {
    JIRA_MOCK_FILE: sprint, RUNNER_REPO: repo, RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json'),
    RUNNER_WORKTREE_ROOT: worktreeRoot, RUNNER_REVIEW_HARNESS: 'claude', CODE_HOST: 'gh',
    PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`, FAKE_GH_LOG: path.join(tmp, 'gh-calls.jsonl'), FAKE_GH_HEAD: REVIEW_SHA, FAKE_GH_PATCH: REVIEW_PATCH,
    FAKE_GH_VIEWER: 'dung', FAKE_GH_PR_COMMENTS: BLIND_PR_COMMENTS,
    ...env,
  });
  const get = async (p: string) => { const res = await fetch(mock.base + p); return [res.status, await res.json()] as const; };
  return { ...mock, get, events };
}

test('review blind: hidden until a reveal; a reveal compares with the viewer\'s PR comments; a skip is logged without a comparison', async (t) => {
  const round = await startReviewRound(t);
  assert.deepEqual((await round.get('/api/review/comments?key=ABC-201'))[1], { ok: true, hidden: true, count: 2, submitted: null });
  assert.equal((await round.post('/api/review/reveal', { key: 'ABC-202' }))[0], 404, 'a task card has no findings to reveal');
  assert.equal((await round.post('/api/review/reveal', { key: 'ABC-201', skip: 'yes' }))[0], 400);

  const [revealCode, revealed] = await round.post('/api/review/reveal', { key: 'ABC-201' });
  assert.deepEqual([revealCode, revealed.skipped, revealed.compareError], [200, false, null]);
  assert.deepEqual(revealed.compare, {
    both: [{ id: 'c1', human: { path: 'src/a.js', line: 3, body: 'Use const, please' } }],
    aiOnly: ['c2'],
    humanOnly: [{ path: 'src/a.js', line: 40, body: 'Missed this' }],
  });
  const [, open] = await round.get('/api/review/comments?key=ABC-201');
  assert.deepEqual([open.hidden, open.comments.length, open.compare], [false, 2, revealed.compare]);

  const [skipCode, skipped] = await round.post('/api/review/reveal', { key: 'ABC-201', skip: true });
  assert.deepEqual([skipCode, skipped.skipped, skipped.compare], [200, true, null]);
  assert.equal((await round.get('/api/review/comments?key=ABC-201'))[1].compare, null, 'a skipped round has no comparison');

  const logged = fs.readFileSync(round.events, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.event === 'blind-review');
  assert.deepEqual(logged.map((e) => [e.task, e.skipped]), [['ABC-201', false], ['ABC-201', true]]);
  assert.deepEqual((await (await fetch(`${round.base}/api/state`)).json()).blindReview, { blind: 1, total: 2 });
});

test('review blind: a code host that cannot compare still reveals, the reason comes back as compareError', async (t) => {
  const round = await startReviewRound(t, { CODE_HOST: 'none' });
  const [code, out] = await round.post('/api/review/reveal', { key: 'ABC-201' });
  assert.equal(code, 200);
  assert.equal(out.compare, null);
  assert.match(out.compareError, /CODE_HOST=gh/);
  assert.equal((await round.get('/api/review/comments?key=ABC-201'))[1].hidden, false);
});

test('transition: partial failure is 200 ok:false with per-item results; the agent adapter queues (WM-26)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, SELFTEST_STOP('ABC-101'));
  const jira = await fakeJira(t, { failKey: 'ABC-114' });
  const { post, card } = await startMock(t, events, { TRACKER: 'rest', JIRA_BASE_URL: jira.url, JIRA_EMAIL: 'a@b.c', JIRA_TOKEN: 'x', JIRA_BOARD_ID: '1' });
  // The server listens before its first REST sprint fetch ends: wait for the card.
  let first;
  for (const deadline = Date.now() + 10000; !(first = await card('ABC-101')) && Date.now() < deadline;) await new Promise((r) => setTimeout(r, 50));
  assert.equal(first?.proposals.length, 2, 'proposals come from the REST sprint');

  const [code, out] = await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'done' }, { issue: 'ABC-114', to: 'indeterminate' }] });
  assert.equal(code, 200);
  assert.equal(out.ok, false);
  assert.equal(out.queued, false);
  assert.equal(out.results.length, 2);
  assert.deepEqual(out.results[0], { issue: 'ABC-109', ok: true });
  assert.equal(out.results[1].issue, 'ABC-114');
  assert.equal(out.results[1].ok, false);
  assert.match(out.results[1].error, /Jira 500/);
  assert.deepEqual(jira.posted.map((p: any) => [p.key, p.body]), [['ABC-109', { transition: { id: '31' } }], ['ABC-114', { transition: { id: '21' } }]]);
  const tr = fs.readFileSync(events, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.event === 'transition');
  assert.deepEqual(tr.map((l) => l.issue), ['ABC-109'], 'one event per success only');

  // Agent adapter: the change is queued in the outbox, nothing is sent to Jira here.
  const dir = path.join(tmp, 'agent');
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(import.meta.dirname, '..', '..', 'mock', 'sprint.json'), path.join(dir, 'sprint.json'));
  const agent = await startMock(t, path.join(tmp, 'events-agent.jsonl'), { TRACKER: 'agent', TRACKER_AGENT_HARNESS: 'claude', TRACKER_AGENT_FILE: path.join(dir, 'sprint.json') });
  fs.writeFileSync(path.join(tmp, 'events-agent.jsonl'), SELFTEST_STOP('ABC-101'));
  const [code2, out2] = await agent.post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'done' }] });
  assert.deepEqual([code2, out2.ok, out2.queued], [200, true, true]);
  const outbox = fs.readFileSync(path.join(dir, 'worklog-outbox.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(outbox.map(({ type, key, to }) => ({ type, key, to })), [{ type: 'transition', key: 'ABC-109', to: 'done' }]);
});

test('transition: stale dialog -> skipped, no write and no event; agent duplicate -> skipped, no second outbox line (WM-26)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, SELFTEST_STOP('ABC-101'));
  const { post, card } = await startMock(t, events);
  const eventCount = () => fs.readFileSync(events, 'utf8').trim().split('\n').filter((l) => JSON.parse(l).event === 'transition').length;

  // ABC-109 is In Progress: asking for In Progress again is a no-op.
  assert.deepEqual(await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'indeterminate' }] }), [200, { ok: true, results: [{ issue: 'ABC-109', ok: true, skipped: 'đã đúng trạng thái' }], queued: false }]);
  assert.equal(eventCount(), 0, 'no event for a skipped item');
  assert.equal((await card('ABC-101')).phases.find((p: any) => p.key === 'ABC-109').statusCategory, 'indeterminate');

  // Applied once, then the same request again (stale dialog): skipped the second time.
  assert.equal((await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'done' }] }))[1].ok, true);
  for (let i = 0; i < 30 && (await card('ABC-101')).phases.find((p: any) => p.key === 'ABC-109').statusCategory !== 'done'; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(eventCount(), 1);
  const [code, out] = await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'done' }] });
  assert.deepEqual([code, out.ok, out.results], [200, true, [{ issue: 'ABC-109', ok: true, skipped: 'đã đúng trạng thái' }]]);
  assert.equal(eventCount(), 1, 'no second event');
});

test('agent queue: a queued change is shown as queued, not as a proposal; the same request again is skipped (WM-26)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const dir = path.join(tmp, 'agent');
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(import.meta.dirname, '..', '..', 'mock', 'sprint.json'), path.join(dir, 'sprint.json'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, SELFTEST_STOP('ABC-101'));
  const { post, card } = await startMock(t, events, { TRACKER: 'agent', TRACKER_AGENT_HARNESS: 'claude', TRACKER_AGENT_FILE: path.join(dir, 'sprint.json') });
  const outbox = () => fs.readFileSync(path.join(dir, 'worklog-outbox.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));

  assert.equal((await card('ABC-101')).proposals.length, 2);
  assert.equal(await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'done' }] }).then((r) => r[1].queued), true);
  let c = await card('ABC-101');
  assert.deepEqual(c.queuedTransitions, [{ issue: 'ABC-109', label: 'Implement', to: 'done' }]);
  assert.deepEqual(c.proposals, [{ issue: 'ABC-114', label: 'Self test', to: 'indeterminate' }], 'the queued one is no longer a proposal');
  assert.equal(outbox().length, 1);

  // The same change again while it waits: skipped, not queued twice.
  assert.deepEqual(await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'done' }] }), [200, { ok: true, results: [{ issue: 'ABC-109', ok: true, skipped: 'đã xếp hàng' }], queued: true }]);
  assert.equal(outbox().length, 1, 'no second line');

  // A different target for the same issue is a new change, not a duplicate.
  assert.equal((await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-114', to: 'indeterminate' }] }))[1].results[0].skipped, undefined);
  assert.equal(outbox().length, 2);
  c = await card('ABC-101');
  assert.deepEqual(c.queuedTransitions.map((q: any) => q.issue), ['ABC-109', 'ABC-114']);
  assert.deepEqual(c.proposals, []);
});

test('transition: the parent task key is accepted like a sub-task; another card\'s parent is refused (WM-26 flow)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, SELFTEST_STOP('ABC-101'));
  const { post, card } = await startMock(t, events);
  const eventCount = () => fs.readFileSync(events, 'utf8').trim().split('\n').filter((l) => JSON.parse(l).event === 'transition').length;

  // ABC-101 (the parent) is In Progress on Jira: asking for In Progress again is a no-op, judged by the parent's statusCategory.
  assert.equal((await card('ABC-101')).statusCategory, 'indeterminate');
  assert.deepEqual(await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-101', to: 'indeterminate' }] }), [200, { ok: true, results: [{ issue: 'ABC-101', ok: true, skipped: 'đã đúng trạng thái' }], queued: false }]);
  assert.equal(eventCount(), 0);

  const [code, out] = await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-101', to: 'done' }] });
  assert.deepEqual([code, out.ok, out.results], [200, true, [{ issue: 'ABC-101', ok: true }]]);
  let c = await card('ABC-101');
  for (let i = 0; i < 30 && c.statusCategory !== 'done'; i++) {
    await new Promise((r) => setTimeout(r, 100));
    c = await card('ABC-101');
  }
  assert.equal(c.statusCategory, 'done', 'the mock applied the parent change');
  const tr = fs.readFileSync(events, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.event === 'transition');
  assert.deepEqual(tr.map(({ task, issue, to }) => ({ task, issue, to })), [{ task: 'ABC-101', issue: 'ABC-101', to: 'done' }]);

  // The parent of another card is still refused: only this card's sub-tasks and its own key.
  const [code2, out2] = await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-102', to: 'done' }] });
  assert.deepEqual([code2, out2.ok], [400, false]);
  assert.match(out2.reason, /Sub-task không thuộc thẻ này/);
});

test('outbox failures: a failed worklog is flagged and returns to the draft; retry queues a new line; dismiss hides it (J1)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const dir = path.join(tmp, 'agent');
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(import.meta.dirname, '..', '..', 'mock', 'sprint.json'), path.join(dir, 'sprint.json'));
  const events = path.join(tmp, 'events.jsonl');
  const today = localDate(new Date());
  const [t0, t1] = [new Date(`${today}T09:00:00`), new Date(`${today}T09:30:00`)];
  fs.writeFileSync(events, [t0, t1].map((ts) => JSON.stringify({ source: 'hook', event: 'stop', task: 'ABC-105', ts: ts.toISOString() })).join('\n') + '\n');
  const { base, post, card } = await startMock(t, events, { TRACKER: 'agent', TRACKER_AGENT_HARNESS: 'claude', TRACKER_AGENT_FILE: path.join(dir, 'sprint.json') });
  const outbox = () => fs.readFileSync(path.join(dir, 'worklog-outbox.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const done = () => fs.readFileSync(path.join(dir, 'worklog-done.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const eventLines = () => fs.readFileSync(events, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const state = async () => jsonOf(await fetch(`${base}/api/state`));
  const draft = async () => jsonOf(await fetch(`${base}/api/worklog-draft?key=ABC-105`));

  assert.deepEqual(await post('/api/worklog', { key: 'ABC-105', date: today, hours: 1.5 }), [200, { ok: true, queued: true }]);
  const line = outbox()[0];
  assert.equal(eventLines().at(-1).outboxId, line.id, 'the worklog event carries the outbox id');
  assert.match(line.marker, /^wm:[0-9a-f]{8}$/, 'the outbox line carries the marker (J3)');
  assert.equal(line.comment, `[${line.marker}]`, 'an empty comment becomes just the marker');
  assert.equal(eventLines().at(-1).marker, line.marker, 'the event records the same marker');
  assert.equal((await draft()).hours, 0, 'the event subtracts the queued time');
  assert.deepEqual((await card('ABC-105')).flags, [], 'no done line yet → no failure');
  assert.equal((await state()).jira.failed, 0);

  fs.writeFileSync(path.join(dir, 'worklog-done.jsonl'), `${JSON.stringify({ id: line.id, ok: false, error: 'mất mạng' })}\n`);
  let c = await card('ABC-105');
  assert.deepEqual(c.flags.map((f: any) => f.text), ['Log 1.5h vào ABC-105 thất bại: mất mạng']);
  assert.equal(c.time.level, 'danger', 'the chip turns red');
  assert.equal((await draft()).hours, 0.5, 'the failed minutes are back in the draft');
  let st = await state();
  assert.equal(st.jira.failed, 1);
  assert.equal(st.jira.failures[0].text, 'Log 1.5h vào ABC-105 thất bại: mất mạng');

  assert.equal((await post('/api/outbox/retry', { id: line.id }))[0], 200);
  const retried = outbox()[1];
  assert.equal(outbox().length, 2, 'retry appends one new line');
  assert.deepEqual(
    [retried.key, retried.minutes, retried.started, retried.comment, retried.remainingMinutes, retried.marker],
    [line.key, line.minutes, line.started, line.comment, line.remainingMinutes, line.marker],
    'the payload is copied, including the marker',
  );
  const retryEvent = eventLines().at(-1);
  assert.deepEqual({ event: retryEvent.event, id: retryEvent.id, newId: retryEvent.newId }, { event: 'outbox-retry', id: line.id, newId: retried.id });
  assert.deepEqual((await card('ABC-105')).flags, [], 'the flag is gone while the retry waits');
  assert.equal((await state()).jira.failed, 0);
  assert.equal((await draft()).hours, 0, 'the retry is queued → subtracted again');

  assert.equal((await post('/api/outbox/retry', { id: line.id }))[0], 404, 'a retried id is no longer open');
  assert.equal((await post('/api/outbox/dismiss', { id: 'no-such-id' }))[0], 404);

  fs.writeFileSync(path.join(dir, 'worklog-done.jsonl'), [...done(), { id: retried.id, ok: false, error: 'vẫn lỗi' }].map((l) => JSON.stringify(l)).join('\n') + '\n');
  c = await card('ABC-105');
  assert.match(c.flags[0].text, /vẫn lỗi/, 'the new attempt failed → the flag is back');
  assert.equal((await draft()).hours, 0.5, 'the hours of the original worklog come back too');
  assert.equal((await state()).jira.failed, 1);

  assert.deepEqual(await post('/api/outbox/dismiss', { id: retried.id }), [200, { ok: true }]);
  assert.deepEqual((await card('ABC-105')).flags, []);
  assert.equal((await state()).jira.failed, 0);
  assert.equal(eventLines().at(-1).event, 'outbox-dismiss');
  assert.equal((await draft()).hours, 0.5, 'a dismissed failure keeps its hours in the draft');

  // A transition failure: the event carries its outbox id, and the card of the issue gets the flag.
  assert.equal((await post('/api/transition', { key: 'ABC-101', items: [{ issue: 'ABC-109', to: 'done' }] }))[0], 200);
  const tr = outbox().find((l) => l.type === 'transition');
  assert.equal(eventLines().at(-1).outboxId, tr.id);
  fs.appendFileSync(path.join(dir, 'worklog-done.jsonl'), `${JSON.stringify({ id: tr.id, ok: false, error: 'bị khoá' })}\n`);
  const failedCard = await card('ABC-101');
  assert.equal(failedCard.flags[0].text, 'Chuyển ABC-109 sang Done thất bại: bị khoá');
});

test('agent queue: the parent task change waits in the outbox like a sub-task, and shows as queued (WM-26 flow)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const dir = path.join(tmp, 'agent');
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(import.meta.dirname, '..', '..', 'mock', 'sprint.json'), path.join(dir, 'sprint.json'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, '');
  const { post, card } = await startMock(t, events, { TRACKER: 'agent', TRACKER_AGENT_HARNESS: 'claude', TRACKER_AGENT_FILE: path.join(dir, 'sprint.json') });
  const outbox = () => fs.readFileSync(path.join(dir, 'worklog-outbox.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));

  // ABC-102: parent To Do, Design In Progress -> the parent is proposed In Progress.
  assert.deepEqual((await card('ABC-102')).proposals, [{ issue: 'ABC-102', label: 'Task (cha)', to: 'indeterminate' }]);
  const [code, out] = await post('/api/transition', { key: 'ABC-102', items: [{ issue: 'ABC-102', to: 'indeterminate' }] });
  assert.deepEqual([code, out.queued], [200, true]);
  assert.deepEqual(outbox().map((l) => [l.type, l.key, l.to]), [['transition', 'ABC-102', 'indeterminate']]);
  const c = await card('ABC-102');
  assert.deepEqual(c.queuedTransitions, [{ issue: 'ABC-102', label: 'Task (cha)', to: 'indeterminate' }]);
  assert.deepEqual(c.proposals, [], 'the queued parent change is no longer a proposal');
});

// Web: the new build (monitor/web/dist) at /, its assets under /assets/, the old board at /legacy, /next redirects to /.
// WORK_MONITOR_WEB_DIST points at a temp dist, so the server never builds during tests.
interface RawReply {
  status: number | undefined;
  type: string | undefined;
  location: string | undefined;
  cache: string | undefined;
  body: string;
}

async function startWeb(t: TestContext, dist: string) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-web-'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, '');
  const port = await freePort();
  const env = { ...process.env, WORK_MONITOR_PORT: String(port), WORK_MONITOR_EVENTS: events, WORK_MONITOR_CONTEXT_DIR: CONTEXT_DIR, WORK_MONITOR_WEB_DIST: dist, TRACKER: 'mock', JIRA_MOCK_FILE: '', RUNNER_REPO: '' };
  const child = spawn(process.execPath, [...NODE_FLAGS, SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  await waitForServer(base, child);
  // Raw request: fetch() would normalise the dot segments and hide the traversal cases.
  const raw = (urlPath: string, headers = {}) => new Promise<RawReply>((resolve, reject) => {
    http.request({ host: '127.0.0.1', port, method: 'GET', path: urlPath, headers: { Host: `localhost:${port}`, ...headers } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: any) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], location: res.headers.location, cache: res.headers['cache-control'], body }));
    }).on('error', reject).end();
  });
  return { base, port, raw };
}

function makeDist(root: string) {
  const dist = path.join(root, 'dist');
  fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), '<meta name="wm-token" content="__WM_TOKEN__"><script src="/assets/app.js"></script>');
  const files = { 'assets/app.js': 'js', 'assets/app.css': 'css', 'assets/logo.svg': 'svg', 'assets/f.woff2': 'woff', 'assets/d.json': '{}', 'assets/p.png': 'png', 'assets/app.js.map': 'map', 'assets/x.bin': 'bin' };
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(dist, f), body);
  return dist;
}

test('web: new board at /, assets under /assets/, token injected, traversal 404', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-web-root-'));
  const dist = makeDist(tmp);
  fs.writeFileSync(path.join(tmp, 'secret.txt'), 'secret');
  fs.writeFileSync(path.join(tmp, 'dist-evil.txt'), 'x');
  const { raw } = await startWeb(t, dist);

  const index = await raw('/');
  assert.equal(index.status, 200);
  assert.equal(index.type, 'text/html; charset=utf-8');
  assert.equal(index.cache, 'no-store', 'the page itself is never cached');
  assert.ok(!index.body.includes('__WM_TOKEN__'));
  assert.match(index.body, /name="wm-token" content="[0-9a-f]{32}"/);
  assert.ok(index.body.includes('<script src="/assets/app.js">'), 'the built page references /assets/');

  // Asset content types, and hashed assets are cached for a year.
  const types = { 'app.js': 'text/javascript', 'app.css': 'text/css', 'logo.svg': 'image/svg+xml', 'f.woff2': 'font/woff2', 'd.json': 'application/json', 'p.png': 'image/png', 'app.js.map': 'application/json', 'x.bin': 'application/octet-stream' };
  for (const [f, type] of Object.entries(types)) {
    const r = await raw(`/assets/${f}`);
    assert.equal(r.status, 200, f);
    assert.equal(r.type?.split(';')[0], type.split(';')[0], f);
    assert.equal(r.cache, 'public, max-age=31536000, immutable', f);
    assert.equal(r.body, fs.readFileSync(path.join(dist, 'assets', f), 'utf8'), `${f} body is the file itself`);
  }

  // Traversal and absolute paths: never a 200, never a file outside dist/assets.
  const bad = [
    '/../secret.txt', '/%2e%2e/secret.txt', '/%2e%2e%2fsecret.txt', '/..%2fsecret.txt', '/%2e%2e%5csecret.txt',
    '/../dist-evil.txt', '/%2e%2e/dist-evil.txt', '/assets/../index.html', '/assets/../../secret.txt', '/assets/..%2f..%2fsecret.txt',
    '/assets/%2e%2e%2f%2e%2e%2fsecret.txt', `/assets/${path.join(tmp, 'secret.txt')}`, '/assets/%2F' + encodeURIComponent(path.join(tmp, 'secret.txt')).slice(3),
    '/assets//etc/passwd', '/assets/%00', '/assets/%E0%A4%A', '/assets', '/assets/', '/assets/nope.js', '/nope.js', '/index.html',
  ];
  for (const p of bad) {
    const r = await raw(p);
    assert.equal(r.status, 404, p);
    assert.ok(!r.body.includes('secret'), p);
  }
});

test('web: /next, /next/ and /next/<anything> redirect to /', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-web-next-'));
  const { raw } = await startWeb(t, makeDist(tmp));
  for (const p of ['/next', '/next/', '/next/assets/app.js', '/next/anything/else']) {
    const r = await raw(p);
    assert.equal(r.status, 301, p);
    assert.equal(r.location, '/', p);
  }
});

test('web: /legacy serves the old board (token and injected functions), /legacy/ redirects', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-web-legacy-'));
  const { base, raw } = await startWeb(t, makeDist(tmp));
  const legacy = await raw('/legacy');
  assert.equal(legacy.status, 200);
  assert.equal(legacy.type, 'text/html; charset=utf-8');
  assert.ok(!legacy.body.includes('__WM_TOKEN__'));
  assert.ok(legacy.body.includes('/*__WM_PROMPT__*/') === false, 'the prompt placeholder is replaced');
  assert.match(legacy.body, /function stepEnded\b/);
  assert.match(legacy.body, /function shouldPrompt\b/);
  assert.match(legacy.body, /function mdToHtml\b/);
  assert.ok(legacy.body.includes('<div id="sprint"') || legacy.body.includes('id="sprint"'), 'the old board markup');
  assert.ok(legacy.body.includes('/vendor/diff2html.min.js'), 'the vendored diff2html still loads');
  // Same token as the new board, so both pages can POST.
  const newToken = /name="wm-token" content="([0-9a-f]{32})"/.exec((await raw('/')).body)![1];
  assert.equal(/const TOKEN = '([0-9a-f]+)'/.exec(legacy.body)![1], newToken);
  // The old page's API calls stay absolute.
  assert.equal((await fetch(base + '/api/state')).status, 200);
  const slash = await raw('/legacy/');
  assert.equal(slash.status, 301);
  assert.equal(slash.location, '/legacy');
});

test('web: no build yet -> 503 text/plain with the build command, /legacy still works', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-web-empty-'));
  const { raw } = await startWeb(t, path.join(tmp, 'missing-dist'));
  for (const p of ['/', '/assets/app.js']) {
    const r = await raw(p);
    assert.equal(r.status, 503, p);
    assert.equal(r.type, 'text/plain; charset=utf-8', p);
    assert.equal(r.body, 'Bản mới chưa được build — chạy: npm run build', p);
  }
  assert.equal((await raw('/legacy')).status, 200, 'the old board still works');
});

// perf: /api/doc finds its card in the last computed state; a preload counts readEvents calls (no production hook).
test('doc lookup: no readEvents / full state() per request once a state exists (perf)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, '.agent-work', 'ABC-101'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.agent-work', 'ABC-101', 'analysis.md'), 'analysis');
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, JSON.stringify({ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'move', column: 'doing', cwd: repo }) + '\n');
  const spyLog = path.join(tmp, 'readEvents.log');
  const preload = path.join(tmp, 'spy.js');
  const eventsModule = path.join(import.meta.dirname, '..', '..', 'lib', 'events.js');
  fs.writeFileSync(preload, `const ev = require(${JSON.stringify(eventsModule)});\nconst orig = ev.readEvents;\nev.readEvents = (...a) => { require('fs').appendFileSync(${JSON.stringify(spyLog)}, 'call\\n'); return orig(...a); };\n`);

  const port = await freePort();
  const env = { ...process.env, WORK_MONITOR_PORT: String(port), WORK_MONITOR_EVENTS: events, WORK_MONITOR_CONTEXT_DIR: CONTEXT_DIR, TRACKER: 'mock', JIRA_MOCK_FILE: '', RUNNER_REPO: '' };
  const child = spawn(process.execPath, [...NODE_FLAGS, '--require', preload, SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  const state = await waitForServer(base, child);
  const calls = () => (fs.existsSync(spyLog) ? fs.readFileSync(spyLog, 'utf8').split('\n').filter(Boolean).length : 0);

  const before = calls();
  for (let i = 0; i < 5; i++) {
    const res = await fetch(`${base}/api/doc?key=ABC-101&file=analysis.md`);
    assert.equal(await res.text(), 'analysis');
  }
  assert.equal(calls() - before, 0, 'doc requests read no events');
});

test('task context: cached docs on the card, /api/doc reads only listed files, refresh needs the token and a known key', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-ctx-'));
  const { base, post, card } = await startMock(t, path.join(tmp, 'events.jsonl'), { WORK_MONITOR_CONTEXT_DIR: path.join(tmp, 'context'), ...docsScript(tmp) });
  const deadline = Date.now() + 5000;
  let c = await card('ABC-101');
  while (Date.now() < deadline && !(c.docs || []).some((d: any) => d.file === 'context/jira.md')) {
    await new Promise((r) => setTimeout(r, 50));
    c = await card('ABC-101');
  }
  assert.equal(c.docs.find((d: any) => d.file === 'context/jira.md').label, 'Jira');
  assert.ok(c.docs.some((d: any) => d.label === 'Đặc tả luồng đăng nhập' && d.file.startsWith('context/')), 'page doc listed');
  assert.equal(c.docs.some((d: any) => d.href && !d.file), false, 'BA links are dropped once the context exists');
  assert.equal(c.context.status, 'ok');
  assert.equal((await jsonOf(await fetch(`${base}/api/state`))).jira.context, true);

  const doc = async (file: any) => {
    const res = await fetch(`${base}/api/doc?key=ABC-101&file=${encodeURIComponent(file)}`);
    return [res.status, await res.text()] as const;
  };
  const [status, text] = await doc('context/jira.md');
  assert.equal(status, 200);
  assert.match(text, /# ABC-101 — Jira/);
  for (const file of ['context/../index.json', 'context/nope.md']) assert.equal((await doc(file))[0], 404, file);

  assert.equal((await post('/api/context/refresh', { key: 'ABC-101' }, {}))[0], 403, 'no token');
  assert.equal((await post('/api/context/refresh', { key: '../ABC-1' }))[0], 400, 'bad key');
  assert.equal((await post('/api/context/refresh', { key: 'ABC-999' }))[0], 400, 'unknown key');
  const [ok, body] = await post('/api/context/refresh', { key: 'ABC-101' });
  assert.equal(ok, 200);
  assert.equal(body.ok, true);
});

test('task context: a task\'s phase sub-tasks are cached in the same jira.md, and linked pages join the card docs', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-ctx-'));
  const { base, card } = await startMock(t, path.join(tmp, 'events.jsonl'), { WORK_MONITOR_CONTEXT_DIR: path.join(tmp, 'context'), ...docsScript(tmp) });
  const deadline = Date.now() + 5000;
  let c = await card('ABC-101');
  while (Date.now() < deadline && !(c.docs || []).some((d: any) => d.file === 'context/jira.md')) {
    await new Promise((r) => setTimeout(r, 50));
    c = await card('ABC-101');
  }
  assert.ok(c.docs.some((d: any) => d.label === 'Đặc tả luồng đăng nhập' && d.file.startsWith('context/')), 'linked page listed');
  const res = await fetch(`${base}/api/doc?key=ABC-101&file=${encodeURIComponent('context/jira.md')}`);
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.match(text, /## Sub-task Implement · ABC-109/);
  assert.match(text, /SUBTASK_CONTEXT_MARKER/);
  assert.equal(c.docs.filter((d: any) => d.label === 'Đặc tả luồng đăng nhập').length, 1, 'one page per URL');
});

test('task context: a tracker without getIssueContext says so and refuses a refresh', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-ctx-'));
  const sprint = path.join(tmp, 'sprint.js');
  fs.writeFileSync(sprint, `process.stdout.write(JSON.stringify({ sprint: null, issues: [] }));`);
  const { base, post } = await startMock(t, path.join(tmp, 'events.jsonl'), { TRACKER: 'script', JIRA_SCRIPT_SPRINT: `"${process.execPath}" "${sprint}"`, JIRA_SCRIPT_CONTEXT: '' });
  assert.equal((await jsonOf(await fetch(`${base}/api/state`))).jira.context, false);
  const [status, body] = await post('/api/context/refresh', { key: 'ABC-101' });
  assert.equal(status, 400);
  assert.equal(body.reason, 'Adapter Jira không hỗ trợ lấy tài liệu');
});

test('task context: a failing script is called once across polls, and the card shows the error', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-ctx-'));
  const sprint = path.join(tmp, 'sprint.js');
  fs.writeFileSync(sprint, `process.stdout.write(JSON.stringify({ sprint: null, issues: [{ key: 'ABC-101', summary: 'T', statusCategory: 'new' }] }));`);
  const calls = path.join(tmp, 'calls.txt');
  const ctx = path.join(tmp, 'ctx.js');
  fs.writeFileSync(ctx, `require('fs').appendFileSync(${JSON.stringify(calls)}, 'x\\n'); process.stderr.write('boom\\n'); process.exit(1);`);
  const { post, card } = await startMock(t, path.join(tmp, 'events.jsonl'), { TRACKER: 'script', JIRA_SCRIPT_SPRINT: `"${process.execPath}" "${sprint}"`, JIRA_SCRIPT_CONTEXT: `"${process.execPath}" "${ctx}"`, WORK_MONITOR_CONTEXT_DIR: path.join(tmp, 'context') });
  const deadline = Date.now() + 5000;
  let c = await card('ABC-101');
  // The card appears only after the sprint script answered (slow on a busy machine): wait for it too.
  while (Date.now() < deadline && c?.context?.status !== 'error') {
    await new Promise((r) => setTimeout(r, 50));
    c = await card('ABC-101');
  }
  assert.ok(c, 'card ABC-101 on the board');
  assert.equal(c.context.status, 'error');
  assert.equal(c.context.error, 'boom');
  const [status] = await post('/api/refresh', {});
  assert.equal(status, 200);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 1, 'no second call without ↻');
});

test('log work: the parent target shows the Jira status, not the column guess', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  // ABC-102 is To Do on Jira (statusCategory new), but an event moves its card to "you" (waiting for the human).
  fs.writeFileSync(events, `${JSON.stringify({ ts: new Date().toISOString(), event: 'waiting', task: 'ABC-102', message: 'AI đang chờ bạn' })}\n`);
  const { base } = await startMock(t, events);
  const card = (await jsonOf(await fetch(`${base}/api/state`))).cards.find((c: any) => c.key === 'ABC-102');
  assert.equal(card.column, 'you');
  const draft = await jsonOf(await fetch(`${base}/api/worklog-draft?key=ABC-102`));
  assert.equal(draft.targets[0].key, 'ABC-102');
  assert.equal(draft.targets[0].statusCategory, 'new');
});

test('worklog day: the drafts of the sprint cards for a date, date validated', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  const today = localDate(new Date());
  const stop = (task: string, time: string) => JSON.stringify({ ts: new Date(`${today}T${time}`).toISOString(), task, event: 'Stop' });
  // On one shared timeline: ABC-101 8:00–8:15 → 0.25 h; ABC-105 9:00–9:30 and 9:30–10:00 (bridged by NOT-1 at
  // 10:00) → 1 h; NOT-1 is not on the board.
  fs.writeFileSync(events, [stop('ABC-105', '09:00:00'), stop('ABC-105', '09:30:00'), stop('ABC-101', '08:00:00'), stop('ABC-101', '08:15:00'), stop('NOT-1', '10:00:00'), stop('NOT-1', '10:10:00')].join('\n') + '\n');
  const { base, card } = await startMock(t, events);

  const day = await jsonOf(await fetch(`${base}/api/worklog-day`));
  assert.equal(day.date, today, 'no date → today');
  assert.deepEqual(day.items.map((i: any) => [i.key, i.hours]), [['ABC-101', 0.25], ['ABC-105', 1]]);
  assert.equal(day.items[0].title, (await card('ABC-101')).title);
  assert.deepEqual(await jsonOf(await fetch(`${base}/api/worklog-day?date=2000-01-03`)), { date: '2000-01-03', items: [] });
  for (const q of ['date=2026-1-5', 'date=yesterday']) {
    const res = await fetch(`${base}/api/worklog-day?${q}`);
    assert.equal(res.status, 400, q);
    assert.ok((await jsonOf(res)).reason, q);
  }
});

test('review tour: hasTour, GET answers 404 / 422 / 200, POST keeps the marks of a known group and hunk only', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  const sprint = path.join(tmp, 'sprint.json');
  const issue = (key: string, summary: string, extra = {}) => ({ key, summary, subtask: false, statusCategory: 'indeterminate', ...extra });
  fs.writeFileSync(sprint, JSON.stringify({
    sprint: { name: 'Sprint tour', start: '2026-11-30T00:00:00Z', end: '2026-12-06T23:59:59Z' },
    issues: [
      issue('ABC-200', 'Review Bộ lọc'),
      issue('ABC-201', 'Review implementation Bộ lọc', { subtask: true, parentKey: 'ABC-200', description: '*What needs to be done:* Review bộ lọc.\n*Why it must be done:* Kiểm tra trước khi merge.\n*PR:* https://github.com/acme/app/pull/7' }),
    ],
  }));
  const work = path.join(repo, '.agent-work', 'ABC-201');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'diff.patch'), 'diff --git a/src.js b/src.js\n--- a/src.js\n+++ b/src.js\n@@ -1 +1 @@\n-a\n+b\n');
  const events = path.join(tmp, 'events.jsonl');
  const { base, post, card } = await startMock(t, events, { JIRA_MOCK_FILE: sprint, RUNNER_REPO: repo, RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json') });
  const getTour = () => fetch(`${base}/api/review/tour?key=ABC-201`);

  assert.equal((await card('ABC-201')).hasTour, false);
  assert.equal((await getTour()).status, 404, 'no tour.json yet');
  fs.writeFileSync(path.join(work, 'tour.json'), '{not json');
  assert.equal((await card('ABC-201')).hasTour, true);
  assert.equal((await getTour()).status, 422, 'a tour that does not parse');

  fs.writeFileSync(path.join(work, 'tour.json'), JSON.stringify({ purpose: 'Lọc đơn', groups: [{ id: 'g1', title: 'Logic', order: 1, hunks: [{ file: 'src.js', newStart: 1, label: 'red', reason: 'state' }] }] }));
  const got = await getTour();
  assert.equal(got.status, 200);
  const body = await got.json();
  assert.equal(body.tour.groups[0].id, 'g1');
  assert.deepEqual(body.state, { understood: [], raised: [], coverage: {} });
  assert.equal(body.verify, null, 'no verify.json yet');
  assert.equal(body.coverage.complete, false);
  assert.deepEqual((await card('ABC-201')).risk, { red: 1, hunks: 1, minutes: 4 }, 'the risk queue numbers of the card');

  const [okCode, ok] = await post('/api/review/tour', { key: 'ABC-201', understood: { group: 'g1', value: true } });
  assert.equal(okCode, 200);
  assert.deepEqual(ok.state.understood, ['g1']);
  const [raiseCode, raised] = await post('/api/review/tour', { key: 'ABC-201', raise: { hunk: 'src.js:1', value: true } });
  assert.equal(raiseCode, 200);
  assert.deepEqual(raised.state, { understood: ['g1'], raised: ['src.js:1'], coverage: {} }, 'the earlier mark stays');
  assert.equal((await post('/api/review/tour', { key: 'ABC-201', understood: { group: 'nope', value: true } }))[0], 400);
  assert.equal((await post('/api/review/tour', { key: 'ABC-201', raise: { hunk: 'other.js:9', value: true } }))[0], 400);
  assert.equal((await post('/api/review/tour', { key: 'ABC-201' }))[0], 400, 'nothing to update');
  assert.deepEqual((await (await getTour()).json()).state, { understood: ['g1'], raised: ['src.js:1'], coverage: {} }, 'the state is on disk');

  // The ledger (docs/13 §5.4 C): a cover mark on a listed hunk, cleared by null; an unknown hunk is refused.
  const [coverCode, covered] = await post('/api/review/tour', { key: 'ABC-201', cover: { hunk: 'src.js:1', state: 'human' } });
  assert.equal(coverCode, 200);
  assert.equal(covered.state.coverage['src.js:1'].state, 'human');
  assert.equal((await getTour().then((r) => r.json())).coverage.red.done, 1, 'the hunk is raised: red, and handled');
  assert.equal((await post('/api/review/tour', { key: 'ABC-201', cover: { hunk: 'other.js:9', state: 'human' } }))[0], 400);
  assert.equal((await post('/api/review/tour', { key: 'ABC-201', cover: { hunk: 'src.js:1', state: 'bogus' } }))[0], 400);
  const [clearCode, cleared] = await post('/api/review/tour', { key: 'ABC-201', cover: { hunk: 'src.js:1', state: null } });
  assert.equal(clearCode, 200);
  assert.deepEqual(cleared.state.coverage, {}, 'null clears the mark');

  // Done warns about an open sổ phủ and still moves the card (docs/13 §5.4 C).
  const [, moved] = await post('/api/transition', { key: 'ABC-201', items: [{ issue: 'ABC-201', to: 'done' }] });
  assert.match(moved.warning, /^Sổ phủ chưa đủ: 1 hunk · 🔴 0\/1 /);
  assert.equal(moved.ok, true);
});

// Verify (docs/13 §5.4 C): RUNNER_VERIFY_CMD runs in the review worktree; one run per key; the result lands in verify.json.
function verifyEnv(tmp: string, command: string): Record<string, string> {
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  const worktrees = path.join(tmp, 'wt');
  const work = path.join(worktrees, 'review-ABC-201', '.agent-work', 'ABC-201');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'reviewed-head'), `${'a'.repeat(40)} https://github.com/acme/app/pull/7\n`);
  return { RUNNER_REPO: repo, RUNNER_WORKTREE_ROOT: worktrees, RUNNER_VERIFY_CMD: command, RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json') };
}

test('review verify: a passing run writes verify.json with the reviewed head; a second run at once answers 409; no worktree 404', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-verify-'));
  const sleepy = `"${process.execPath}" -e "setTimeout(() => process.exit(0), 1500)"`;
  const { post } = await startMock(t, path.join(tmp, 'events.jsonl'), verifyEnv(tmp, sleepy));

  const runs = await Promise.all([post('/api/review/verify', { key: 'ABC-201' }), post('/api/review/verify', { key: 'ABC-201' })]);
  assert.deepEqual(runs.map(([code]) => code).sort(), [200, 409], 'one run at a time per key');
  const [, passed] = runs.find(([code]) => code === 200)!;
  assert.equal(passed.verify.ok, true);
  assert.equal(passed.verify.code, 0);
  assert.equal(passed.verify.head, 'a'.repeat(40));
  assert.equal(passed.verify.command, sleepy);
  const onDisk = JSON.parse(fs.readFileSync(path.join(tmp, 'wt', 'review-ABC-201', '.agent-work', 'ABC-201', 'verify.json'), 'utf8'));
  assert.deepEqual(onDisk, passed.verify);

  assert.equal((await post('/api/review/verify', { key: 'ABC-204' }))[0], 404, 'no review worktree');
  assert.equal((await post('/api/review/verify', {}))[0], 400, 'the key is required');
});

test('review verify: a failing run is ok false, with its output in the tail', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-verify-'));
  const failing = `"${process.execPath}" -e "console.log('boom'); process.exit(1)"`;
  const { post } = await startMock(t, path.join(tmp, 'events.jsonl'), verifyEnv(tmp, failing));

  const [code, body] = await post('/api/review/verify', { key: 'ABC-201' });
  assert.equal(code, 200);
  assert.equal(body.verify.ok, false);
  assert.equal(body.verify.code, 1);
  assert.match(body.verify.tail, /boom/);
});
