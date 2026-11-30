'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const SERVER = path.join(__dirname, '..', 'server.js');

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

  const port = 40000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, WORK_MONITOR_PORT: String(port), WORK_MONITOR_EVENTS: events, JIRA_ADAPTER: 'mock', RUNNER_REPO: '' };
  const child = spawn(process.execPath, [SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  let state;
  for (let i = 0; i < 50 && !state; i++) {
    try { state = await (await fetch(`${base}/api/state`)).json(); } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(state, 'server started');

  const card = state.cards.find((c) => c.key === 'ABC-101');
  assert.deepEqual(card.docs.map((d) => d.label), ['BA 1', 'BA 2', 'analysis.md', 'PLAN.md', 'zz-notes.md']);
  assert.deepEqual(state.cards.find((c) => c.key === 'ABC-102').docs.map((d) => d.label), ['BA'], 'no event cwd → no agent docs');

  const doc = async (key, file) => {
    const res = await fetch(`${base}/api/doc?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}`);
    return [res.status, await res.text()];
  };
  assert.deepEqual(await doc('ABC-101', 'analysis.md'), [200, 'content of analysis.md']);
  for (const [key, file] of [['ABC-101', '../../secret.md'], ['ABC-101', path.join(repo, 'secret.md')], ['ABC-101', 'status.jsonl'], ['ABC-101', 'runs/x.md'], ['ABC-102', 'other.md'], ['../ABC-102', 'other.md']]) {
    assert.equal((await doc(key, file))[0], 404, `${key} ${file}`);
  }

  // DNS rebinding: a foreign Host header is refused on GET and POST.
  const status = (method, host) => new Promise((resolve, reject) => {
    http.request({ host: '127.0.0.1', port, method, path: '/api/doc?key=ABC-101&file=analysis.md', headers: { Host: host } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end();
  });
  assert.equal(await status('GET', 'evil.example:' + port), 403);
  assert.equal(await status('POST', 'evil.example:' + port), 403);
  assert.equal(await status('GET', `localhost:${port}`), 200);
});

test('time: card.analyzed, badges, capacity and POST /api/days-off (WM-19)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, '.agent-work', 'ABC-101'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.agent-work', 'ABC-101', 'analysis.md'), 'analysis');
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, JSON.stringify({ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'move', column: 'doing', cwd: repo }) + '\n');

  const port = 40000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, WORK_MONITOR_PORT: String(port), WORK_MONITOR_EVENTS: events, JIRA_ADAPTER: 'mock', RUNNER_REPO: '' };
  const child = spawn(process.execPath, [SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  const getState = async () => (await fetch(`${base}/api/state`)).json();
  let state;
  for (let i = 0; i < 50 && !state; i++) {
    try { state = await getState(); } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(state, 'server started');

  const card = (key) => state.cards.find((c) => c.key === key);
  assert.equal(card('ABC-101').analyzed, true);
  assert.equal(card('ABC-102').analyzed, false);
  assert.equal(card('ABC-104').time, null, 'Done card has no badge');
  assert.ok(card('ABC-101').time, 'card with OE has a badge');
  for (const k of ['week', 'hours', 'warnings']) assert.ok(k in state.capacity, k);

  const token = /const TOKEN = '([0-9a-f]+)'/.exec(await (await fetch(base + '/')).text())[1];
  // http.request: sets Origin by hand, like the page's own origin.
  const post = (body, headers = {}) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/days-off', headers: { 'Content-Type': 'application/json', Origin: base, 'Content-Length': Buffer.byteLength(data), ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve([res.statusCode, JSON.parse(text)]));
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
async function startMock(t, events) {
  const port = 40000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, WORK_MONITOR_PORT: String(port), WORK_MONITOR_EVENTS: events, JIRA_ADAPTER: 'mock', JIRA_MOCK_FILE: '', RUNNER_REPO: '' };
  const child = spawn(process.execPath, [SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  let state;
  for (let i = 0; i < 50 && !state; i++) {
    try { state = await (await fetch(`${base}/api/state`)).json(); } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(state, 'server started');
  const html = await (await fetch(base + '/')).text();
  const token = /const TOKEN = '([0-9a-f]+)'/.exec(html)[1];
  const post = (p, body, headers = { 'X-WM-Token': token }) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { 'Content-Type': 'application/json', Origin: base, 'Content-Length': Buffer.byteLength(data), ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve([res.statusCode, JSON.parse(text)]));
    }).on('error', reject).end(data);
  });
  const card = async (key) => (await (await fetch(`${base}/api/state`)).json()).cards.find((c) => c.key === key);
  return { base, html, post, card };
}

// shortcut: these date cases can flake if the run crosses midnight.
test('log work: guard, validation, mock log, event, draft, page injection (WM-20)', async (t) => {
  const { localDate, logDates } = require('../lib/time');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, '');
  const { base, html, post, card } = await startMock(t, events);

  assert.match(html, /function stepEnded/);
  assert.match(html, /function shouldPrompt/);
  assert.ok(!html.includes('/*__WM_PROMPT__*/'), 'placeholder replaced');

  const today = localDate(new Date());
  const shift = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return localDate(d); };
  const tomorrow = shift(today, 1);
  const beforeMonday = shift(logDates(today)[0], -1);
  const ok = { key: 'ABC-105', date: today, hours: 1.5, remaining: 2, comment: 'x' };

  assert.equal((await post('/api/worklog', ok, {}))[0], 403, 'no token');
  for (const [name, body] of [
    ['bad key', { ...ok, key: 'abc' }], ['not a card', { ...ok, key: 'ZZZ-1' }],
    ['hours 0', { ...ok, hours: 0 }], ['hours 13', { ...ok, hours: 13 }], ['hours string', { ...ok, hours: '1' }],
    ['tomorrow', { ...ok, date: tomorrow }], ['Monday − 1', { ...ok, date: beforeMonday }],
    ['remaining −1', { ...ok, remaining: -1 }], ['remaining 1000', { ...ok, remaining: 1000 }],
    ['comment not a string', { ...ok, comment: 5 }], ['comment > 4000', { ...ok, comment: 'x'.repeat(4001) }],
    ['null body', null],
  ]) {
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
  assert.deepEqual([lines[0].remainingMinutes, lines[0].reason], [120, 'x'], 'remaining set above the auto value → raise reason kept (WM-21)');

  const { remaining, ...noRemaining } = ok;
  assert.deepEqual(await post('/api/worklog', { ...noRemaining, hours: 0.5 }), [200, { ok: true }], 'no remaining key → auto');
  c = await card('ABC-105');
  assert.deepEqual([c.logged, c.remaining], [2, 1.5]);
  assert.deepEqual(await post('/api/worklog', { ...ok, hours: 0.25, remaining: '', comment: undefined }), [200, { ok: true }], "remaining '' → auto");

  assert.deepEqual(await post('/api/worklog', { ...ok, hours: 0.25, remaining: 1, comment: 'lower' }), [200, { ok: true }]);
  const last = JSON.parse(fs.readFileSync(events, 'utf8').trim().split('\n').pop());
  assert.deepEqual([last.remainingMinutes, last.reason], [60, undefined], 'remaining set to the auto value or lower → no reason');
  const report = await (await fetch(`${base}/api/report`)).text();
  assert.match(report, /^Báo cáo estimate/);
  assert.match(report, /- ABC-105 .*OE 8h · đã log 2\.5h · còn 1h/);
  assert.match(report, new RegExp(`· ${today}: tăng remaining lên 2h — x`));
  assert.doesNotMatch(report, /lower/);

  const draft = await (await fetch(`${base}/api/worklog-draft?key=ABC-105`)).json();
  assert.equal(draft.ok, true);
  assert.deepEqual(draft.dates, logDates(today));
  assert.equal(draft.date, today);
  assert.equal(typeof draft.hours, 'number');
  assert.equal(draft.oe, 8);
  for (const q of ['key=abc', 'key=ZZZ-1', `key=ABC-105&date=${tomorrow}`, `key=ABC-105&date=${beforeMonday}`]) {
    const res = await fetch(`${base}/api/worklog-draft?${q}`);
    assert.equal(res.status, 400, q);
    assert.ok((await res.json()).reason, q);
  }
  assert.equal((await card('ABC-104')).time, null, 'logged Done card has no badge');
});

test('log work: the Jira write succeeded but the event cannot be written → 200 + warning (WM-20)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events-dir');
  fs.mkdirSync(events); // readEvents → [], appendEvent throws
  const { post, card } = await startMock(t, events);
  const { localDate } = require('../lib/time');
  const [code, out] = await post('/api/worklog', { key: 'ABC-105', date: localDate(new Date()), hours: 1 });
  assert.equal(code, 200);
  assert.equal(out.ok, true);
  assert.match(out.warning, /nháp có thể bị trùng/);
  assert.equal((await card('ABC-105')).logged, 1, 'the log still reached the (mock) Jira');
});

test('log work: targets = the card or its phase sub-tasks, default = current phase (Part B)', async (t) => {
  const { localDate } = require('../lib/time');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, '');
  const { base, post, card } = await startMock(t, events);
  const today = localDate(new Date());

  // ABC-101: Implement (ABC-109) is In Progress, so it is the current phase.
  const draft = await (await fetch(`${base}/api/worklog-draft?key=ABC-101`)).json();
  assert.equal(draft.target, 'ABC-109');
  assert.deepEqual(draft.targets.map((x) => x.key), ['ABC-101', 'ABC-106', 'ABC-108', 'ABC-109', 'ABC-114']);
  assert.equal(draft.targets[0].label, 'Task (cha)');
  const impl = draft.targets.find((x) => x.key === 'ABC-109');
  assert.deepEqual([impl.oe, impl.logged, impl.remaining], [4, 2, 2]);

  // A target sub-task: the adapter gets its key, the event keeps the parent as task and names the sub-task in issue.
  assert.deepEqual(await post('/api/worklog', { key: 'ABC-101', target: 'ABC-114', date: today, hours: 0.5 }), [200, { ok: true }]);
  let lines = fs.readFileSync(events, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map(({ task, issue, minutes }) => ({ task, issue, minutes })), [{ task: 'ABC-101', issue: 'ABC-114', minutes: 30 }]);
  const after = await card('ABC-101');
  assert.equal(after.phases.find((p) => p.key === 'ABC-114').logged, 0.5, 'the mock logged on the sub-task');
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
  fs.writeFileSync(path.join(work, 'sessions.json'), JSON.stringify({ analyze: { harness: 'claude', id }, 'self-review': { harness: 'claude', id } }));
  const events = path.join(tmp, 'events.jsonl');
  fs.writeFileSync(events, JSON.stringify({ ts: '2026-11-29T10:00:00Z', task: 'ABC-101', event: 'move', column: 'doing', cwd: repo }) + '\n');

  const port = 40000 + Math.floor(Math.random() * 20000);
  // Harness pinned: a shell with RUNNER_HARNESS=gemini (company laptop) must not change the result.
  const env = { ...process.env, WORK_MONITOR_PORT: String(port), WORK_MONITOR_EVENTS: events, JIRA_ADAPTER: 'mock', RUNNER_REPO: repo, RUNNER_HARNESS: 'claude', RUNNER_REVIEW_HARNESS: '' };
  const child = spawn(process.execPath, [SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  let state;
  for (let i = 0; i < 50 && !state; i++) {
    try { state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json(); } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(state, 'server started');
  assert.equal(state.runner.enabled, true);
  assert.deepEqual(state.cards.find((c) => c.key === 'ABC-101').resumable, ['analyze']);
});

test('vendor: only the listed diff2html files are served (WM-25)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-srv-'));
  const { base } = await startMock(t, path.join(tmp, 'events.jsonl'));
  const js = await fetch(base + '/vendor/diff2html.min.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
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
  fs.copyFileSync(path.join(__dirname, '..', '..', '.agents', 'skills', 'plan-writer', 'SKILL.md'), file);
  const events = path.join(tmp, 'events.jsonl');
  const env = { ...process.env, WORK_MONITOR_PORT: String(40000 + Math.floor(Math.random() * 20000)), WORK_MONITOR_EVENTS: events, JIRA_ADAPTER: 'mock', RUNNER_REPO: repo, RUNNER_SKILLS_DIR: path.join(tmp, 'skills'), RUNNER_AGENTS_FILE: path.join(tmp, 'agents.json') };
  const port = env.WORK_MONITOR_PORT;
  const child = spawn(process.execPath, [SERVER], { env, stdio: 'ignore' });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  let state;
  for (let i = 0; i < 50 && !state; i++) {
    try { state = await (await fetch(`${base}/api/state`)).json(); } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(state, 'server started');
  const token = /const TOKEN = '([0-9a-f]+)'/.exec(await (await fetch(base + '/')).text())[1];
  const post = (body) => fetch(`${base}/api/skill`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-WM-Token': token }, body: JSON.stringify(body) });

  const got = await (await fetch(`${base}/api/skill?name=plan-writer`)).json();
  assert.equal(got.ok, true);
  assert.equal(got.name, 'plan-writer');
  assert.ok(got.sections.some((s) => s.locked), 'Report status is locked');
  assert.equal(fs.existsSync(path.join(tmp, 'skills', 'code-reviewer')), false);
  assert.equal((await fetch(`${base}/api/skill?name=..%2Fplan-writer`)).status, 404, 'traversal name');
  assert.equal((await fetch(`${base}/api/skill?name=nope`)).status, 404, 'unknown name');

  const before = fs.readFileSync(file, 'utf8');
  const edit = { name: 'plan-writer', version: got.version, description: 'Edited: from the test', preamble: got.preamble, sections: got.sections.map((s) => ({ heading: s.heading, body: s.body })) };
  const ok = await post(edit);
  assert.equal(ok.status, 200);
  const saved = await ok.json();
  assert.equal(saved.ok, true);
  assert.notEqual(saved.version, got.version);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^description: "Edited: from the test"\r?$/m);
  const noDesc = (s) => s.replace(/^description:.*$/m, '');
  assert.equal(noDesc(text), noDesc(before), 'only the description changed');
  assert.equal(text.includes('\r\n'), before.includes('\r\n'), 'EOL kept');

  const stale = await post(edit);
  assert.equal(stale.status, 409);
  assert.equal((await post({ ...edit, name: 'nope' })).status, 404);
  assert.equal((await fetch(`${base}/api/skill?name=plan-writer`)).status, 200);
});
