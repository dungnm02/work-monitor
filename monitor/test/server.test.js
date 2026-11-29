'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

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
