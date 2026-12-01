'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  contextRoot, slugify, renderContext, writeContext, readIndex, contextDocs, readContextFile, createContextQueue,
} = require('../lib/task-context');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'task-context-test-'));
const data = (over = {}) => ({ key: 'ABC-1', description: 'Mô tả', comments: [], pages: [], ...over });

test('contextRoot: env override, else ~/.work-monitor/context', () => {
  assert.equal(contextRoot({ WORK_MONITOR_CONTEXT_DIR: '/x/ctx' }), '/x/ctx');
  assert.equal(contextRoot({}), path.join(os.homedir(), '.work-monitor', 'context'));
});

test('slugify: accents, đ and symbols become a plain slug', () => {
  assert.equal(slugify('Đặc tả màn hình X / v2'), 'dac-ta-man-hinh-x-v2');
  assert.equal(slugify('!!!'), 'trang');
  assert.equal(slugify(''), 'trang');
  assert.ok(slugify('a'.repeat(100)).length <= 60);
});

test('renderContext: same page title gives <slug>.md and <slug>-2.md', () => {
  const files = renderContext(data({ pages: [
    { title: 'Đặc tả', url: 'https://x/1', content: 'a' },
    { title: 'Đặc tả', url: 'https://x/2', content: 'b' },
  ] }));
  assert.deepEqual(files.map((f) => f.file), ['jira.md', 'dac-ta.md', 'dac-ta-2.md']);
  assert.equal(files[0].title, 'Jira');
  assert.equal(files[0].url, null);
  assert.match(files[1].text, /^# Đặc tả\n\nNguồn: https:\/\/x\/1\n\na$/);
});

test('renderContext: a page titled Jira cannot overwrite jira.md', () => {
  const files = renderContext(data({ pages: [{ title: 'Jira', url: 'u', content: 'c' }] }));
  assert.deepEqual(files.map((f) => f.file), ['jira.md', 'jira-2.md']);
});

test('renderContext: comments are listed oldest first under their heading', () => {
  const [jira] = renderContext(data({ comments: [
    { author: 'B', created: '2026-11-30T10:00:00+07:00', body: 'sau' },
    { author: 'A', created: '2026-11-30T09:00:00+07:00', body: 'trước' },
  ] }));
  assert.match(jira.text, /# ABC-1 — Jira[\s\S]*## Description\n\nMô tả[\s\S]*## Comments[\s\S]*### A · 2026-11-30T09:00:00\+07:00\n\ntrước\n\n### B · 2026-11-30T10:00:00\+07:00\n\nsau/);
});

test('renderContext: a page over 500 000 characters is cut and noted', () => {
  const files = renderContext(data({ pages: [{ title: 'Lớn', url: 'u', content: 'x'.repeat(600000) }] }));
  const page = files.find((f) => f.file === 'lon.md');
  assert.ok(page.text.length < 600000);
  assert.match(page.text, /… \(cắt bớt, trang dài 600000 ký tự\)$/);
});

test('renderContext: a failed page keeps its entry with the error text', () => {
  const files = renderContext(data({ pages: [{ title: 'Khoá', url: 'u', content: null, error: 'Không có quyền đọc' }] }));
  assert.equal(files[1].error, 'Không có quyền đọc');
  assert.match(files[1].text, /Không đọc được: Không có quyền đọc/);
});

test('renderContext: a page without a usable title is named by its url, in the entry and the heading', () => {
  const url = 'https://acme.atlassian.net/wiki/spaces/A/pages/5';
  const files = renderContext(data({ pages: [{ title: undefined, url, content: 'x' }, { title: '   ', url: url + '/2', content: 'y' }] }));
  assert.equal(files[1].title, url);
  assert.equal(files[1].file, `${slugify(url)}.md`);
  assert.ok(files[1].text.startsWith(`# ${url}\n`), files[1].text);
  assert.equal(files[2].title, url + '/2');
  assert.ok(files[2].text.startsWith(`# ${url}/2\n`), files[2].text);
});

test('renderContext: with 31 pages, 30 files are kept and the note is in jira.md', () => {
  const pages = Array.from({ length: 31 }, (_, i) => ({ title: `Trang ${i + 1}`, url: `u${i}`, content: 'c' }));
  const files = renderContext(data({ pages }));
  assert.equal(files.length, 31);
  assert.match(files[0].text, /## Ghi chú[\s\S]*31/);
});

test('writeContext then readIndex round-trips the index', () => {
  const root = tmp();
  const index = writeContext(root, 'ABC-1', data({ pages: [{ title: 'P', url: 'u', content: 'c' }] }), new Date('2026-12-01T01:00:00Z'));
  assert.equal(index.fetchedAt, '2026-12-01T01:00:00.000Z');
  assert.deepEqual(readIndex(root, 'ABC-1'), index);
  assert.deepEqual(index.files.map((f) => f.file), ['jira.md', 'p.md']);
  assert.equal(readIndex(root, 'ABC-404'), null);
});

test('writeContext: a second write replaces the files and leaves no tmp or old folders', () => {
  const root = tmp();
  writeContext(root, 'ABC-1', data({ pages: [{ title: 'Cũ', url: 'u', content: 'c' }] }));
  writeContext(root, 'ABC-1', data({ description: 'Mới' }));
  assert.deepEqual(readIndex(root, 'ABC-1').files.map((f) => f.file), ['jira.md']);
  assert.match(fs.readFileSync(path.join(root, 'ABC-1', 'jira.md'), 'utf8'), /Mới/);
  assert.deepEqual(fs.readdirSync(root), ['ABC-1']);
});

test('writeContext: a bad key throws and creates nothing', () => {
  const base = tmp();
  const root = path.join(base, 'root');
  assert.throws(() => writeContext(root, '../ABC-1', data({ key: '../ABC-1' })));
  assert.equal(fs.existsSync(path.join(base, 'ABC-1')), false);
  assert.equal(fs.existsSync(root), false);
  assert.equal(readIndex(root, '../ABC-1'), null);
});

test('readContextFile: only files listed in the index are read', () => {
  const root = tmp();
  writeContext(root, 'ABC-1', data());
  assert.equal(readContextFile(root, 'ABC-1', 'jira.md').toString('utf8').includes('Mô tả'), true);
  assert.equal(readContextFile(root, 'ABC-1', 'nope.md'), null);
  assert.equal(readContextFile(root, 'ABC-1', '../index.json'), null);
  assert.equal(readContextFile(root, '../ABC-1', 'jira.md'), null);
});

test('contextDocs: maps index files to doc links', () => {
  const root = tmp();
  const index = writeContext(root, 'ABC-1', data({ pages: [
    { title: 'Đặc tả', url: 'https://x/wiki/1', content: 'c' },
    { title: 'Khoá', url: 'https://x/wiki/2', content: null, error: 'Không có quyền đọc' },
  ] }));
  assert.deepEqual(contextDocs(index), [
    { label: 'Jira', file: 'context/jira.md', href: null, source: 'context' },
    { label: 'Đặc tả', file: 'context/dac-ta.md', href: 'https://x/wiki/1', source: 'context' },
    { label: 'Khoá', file: 'context/khoa.md', href: 'https://x/wiki/2', source: 'context', error: 'Không có quyền đọc' },
  ]);
});

test('queue: two enqueue calls for one key give one getContext call', async () => {
  const root = tmp();
  let calls = 0;
  const q = createContextQueue({ root, getContext: async () => { calls++; return data(); }, onChange: () => {}, log: () => {} });
  assert.equal(q.enqueue('ABC-1'), true);
  assert.equal(q.enqueue('ABC-1'), false);
  await q.idle();
  assert.equal(calls, 1);
  assert.deepEqual(q.status('ABC-1').status, 'ok');
  assert.deepEqual(q.status('ABC-2'), { status: 'none' });
});

test('queue: a throwing getContext keeps the old folder, and is not retried without force', async () => {
  const root = tmp();
  writeContext(root, 'ABC-1', data({ description: 'Bản cũ' }));
  const before = fs.readFileSync(path.join(root, 'ABC-1', 'jira.md'));
  let calls = 0;
  const q = createContextQueue({ root, getContext: async () => { calls++; throw new Error('Script lỗi'); }, onChange: () => {}, log: () => {} });
  assert.equal(q.enqueue('ABC-1'), true);
  await q.idle();
  assert.deepEqual(q.status('ABC-1'), { status: 'error', error: 'Script lỗi' });
  assert.deepEqual(fs.readFileSync(path.join(root, 'ABC-1', 'jira.md')), before);
  assert.equal(q.enqueue('ABC-1'), false);
  assert.equal(q.enqueue('ABC-1', { force: true }), true);
  await q.idle();
  assert.equal(calls, 2);
});

test('queue: keys run one after another', async () => {
  const root = tmp();
  const events = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const q = createContextQueue({
    root,
    getContext: async (key) => { events.push(`start ${key}`); await sleep(20); events.push(`end ${key}`); return data({ key }); },
    onChange: () => {},
    log: () => {},
  });
  q.enqueue('ABC-1');
  q.enqueue('ABC-2');
  await q.idle();
  assert.deepEqual(events, ['start ABC-1', 'end ABC-1', 'start ABC-2', 'end ABC-2']);
});

test('queue: onChange runs when a key is queued and when it finishes', async () => {
  const root = tmp();
  let changes = 0;
  const q = createContextQueue({ root, getContext: async () => data(), onChange: () => changes++, log: () => {} });
  q.enqueue('ABC-1');
  await q.idle();
  assert.equal(changes, 2);
});
