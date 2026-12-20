import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  contextRoot, slugify, renderContext, writeContext, readIndex, contextDocs, readContextFile, createContextQueue, gatherContext, hasImplementContext,
} from '../src/context/task-context.ts';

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
  assert.equal(files[0]!.title, 'Jira');
  assert.equal(files[0]!.url, null);
  assert.match(files[1]!.text, /^# Đặc tả\n\nNguồn: https:\/\/x\/1\n\na$/);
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
  assert.match(jira!.text, /# ABC-1 — Jira[\s\S]*## Description\n\nMô tả[\s\S]*## Comments[\s\S]*### A · 2026-11-30T09:00:00\+07:00\n\ntrước\n\n### B · 2026-11-30T10:00:00\+07:00\n\nsau/);
});

test('renderContext: a page over 500 000 characters is cut and noted', () => {
  const files = renderContext(data({ pages: [{ title: 'Lớn', url: 'u', content: 'x'.repeat(600000) }] }));
  const page = files.find((f) => f.file === 'lon.md')!;
  assert.ok(page!.text.length < 600000);
  assert.match(page!.text, /… \(cắt bớt, trang dài 600000 ký tự\)$/);
});

test('renderContext: a failed page keeps its entry with the error text', () => {
  const files = renderContext(data({ pages: [{ title: 'Khoá', url: 'u', content: null, error: 'Không có quyền đọc' }] }));
  assert.equal(files[1]!.error, 'Không có quyền đọc');
  assert.match(files[1]!.text, /Không đọc được: Không có quyền đọc/);
});

test('renderContext: a page without a usable title is named by its url, in the entry and the heading', () => {
  const url = 'https://acme.atlassian.net/wiki/spaces/A/pages/5';
  const files = renderContext(data({ pages: [{ title: undefined, url, content: 'x' }, { title: '   ', url: url + '/2', content: 'y' }] }));
  assert.equal(files[1]!.title, url);
  assert.equal(files[1]!.file, `${slugify(url)}.md`);
  assert.ok(files[1]!.text.startsWith(`# ${url}\n`), files[1]!.text);
  assert.equal(files[2]!.title, url + '/2');
  assert.ok(files[2]!.text.startsWith(`# ${url}/2\n`), files[2]!.text);
});

test('renderContext: with 31 pages, 30 files are kept and the note is in jira.md', () => {
  const pages = Array.from({ length: 31 }, (_, i) => ({ title: `Trang ${i + 1}`, url: `u${i}`, content: 'c' }));
  const files = renderContext(data({ pages }));
  assert.equal(files.length, 31);
  assert.match(files[0]!.text, /## Ghi chú[\s\S]*31/);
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
  assert.deepEqual(readIndex(root, 'ABC-1')!.files.map((f) => f.file), ['jira.md']);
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
  assert.equal(readContextFile(root, 'ABC-1', 'jira.md')!.toString('utf8').includes('Mô tả'), true);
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
  const events: string[] = [];
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const q = createContextQueue({
    root,
    getContext: async (key: string) => { events.push(`start ${key}`); await sleep(20); events.push(`end ${key}`); return data({ key }); },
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

const docsOf = (over: { canRead?: (url: string) => boolean; getPage?: (url: string) => Promise<{ title: string | null; markdown: string }> } = {}) => ({
  kind: 'none' as const,
  canRead: () => false,
  getPage: async () => ({ title: null, markdown: '' }),
  ...over,
});

test('gatherContext: parent first, then sub-tasks in the given order; only the listed keys are fetched', async () => {
  const calls: string[] = [];
  const tracker = { getIssueContext: async (key: string) => { calls.push(key); return { description: `d ${key}`, comments: [] }; } };
  const got = await gatherContext({ tracker, docs: docsOf() }, 'ABC-101', [{ key: 'ABC-108', label: 'Design' }, { key: 'ABC-109', label: 'Implement' }]);
  assert.deepEqual(calls, ['ABC-101', 'ABC-108', 'ABC-109']);
  assert.deepEqual(got.subtasks.map((s) => [s.key, s.label, s.description, s.error]), [['ABC-108', 'Design', 'd ABC-108', null], ['ABC-109', 'Implement', 'd ABC-109', null]]);
});

test('gatherContext: no sub-tasks means only the parent is fetched, with an empty subtasks list', async () => {
  const calls: string[] = [];
  const tracker = { getIssueContext: async (key: string) => { calls.push(key); return { description: 'x', comments: [] }; } };
  const got = await gatherContext({ tracker, docs: docsOf() }, 'ABC-101', []);
  assert.deepEqual(calls, ['ABC-101']);
  assert.deepEqual(got, { description: 'x', comments: [], pages: [], subtasks: [] });
});

test('gatherContext: links from parent and sub-tasks are fetched once, deduped, filtered by canRead, and an error becomes a page', async () => {
  const fetched: string[] = [];
  const tracker = {
    getIssueContext: async (key: string) => key === 'ABC-101'
      ? { description: 'Spec https://x/1 và https://skip/1.', comments: [{ body: 'xem https://x/1' }] }
      : { description: 'https://x/2', comments: [{ body: 'again https://x/1' }] },
  };
  const docs = docsOf({
    canRead: (url) => url.startsWith('https://x/'),
    getPage: async (url) => {
      fetched.push(url);
      if (url === 'https://x/2') throw new Error('Không có quyền đọc');
      return { title: 'Spec', markdown: 'a' };
    },
  });
  const got = await gatherContext({ tracker, docs }, 'ABC-101', [{ key: 'ABC-109', label: 'Implement' }]);
  assert.deepEqual(fetched, ['https://x/1', 'https://x/2']);
  assert.deepEqual(got.pages, [
    { title: 'Spec', url: 'https://x/1', content: 'a' },
    { title: 'https://x/2', url: 'https://x/2', content: null, error: 'Không có quyền đọc' },
  ]);
});

test('gatherContext: a failing sub-task is recorded and the other sub-tasks and pages are kept', async () => {
  const tracker = {
    getIssueContext: async (key: string) => {
      if (key === 'ABC-108') throw new Error('Hết hạn token');
      return { description: `d ${key} https://x/${key}`, comments: [{ author: 'A', created: '2026-11-30T09:00:00+07:00', body: 'c' }] };
    },
  };
  const docs = docsOf({ canRead: () => true, getPage: async (url) => ({ title: url, markdown: 'p' }) });
  const got = await gatherContext({ tracker, docs }, 'ABC-101', [{ key: 'ABC-108', label: 'Design' }, { key: 'ABC-109', label: 'Implement' }]);
  assert.deepEqual(got.subtasks[0]!, { key: 'ABC-108', label: 'Design', description: null, comments: [], error: 'Hết hạn token' });
  assert.equal(got.subtasks[1]!.error, null);
  assert.equal(got.subtasks[1]!.description, 'd ABC-109 https://x/ABC-109');
  assert.deepEqual(got.pages.map((p) => p.title), ['https://x/ABC-101', 'https://x/ABC-109']);
});

test('gatherContext: a failing parent rejects and no sub-task is fetched', async () => {
  const calls: string[] = [];
  const tracker = { getIssueContext: async (key: string) => { calls.push(key); throw new Error('Script lỗi'); } };
  await assert.rejects(gatherContext({ tracker, docs: docsOf() }, 'ABC-101', [{ key: 'ABC-109', label: 'Implement' }]), /Script lỗi/);
  assert.deepEqual(calls, ['ABC-101']);
});

test('gatherContext: related entries keep their kind; plain entries have no kind', async () => {
  const tracker = { getIssueContext: async (key: string) => ({ description: `d ${key}`, comments: [] }) };
  const got = await gatherContext({ tracker, docs: docsOf() }, 'RV-1', [
    { key: 'IMPL-1', label: 'Implement task', kind: 'related' },
    { key: 'IMPL-2', label: 'Analyze', kind: 'related' },
    { key: 'ABC-108', label: 'Design' },
  ]);
  assert.deepEqual(got.subtasks.map((s) => [s.key, s.label, s.kind]), [['IMPL-1', 'Implement task', 'related'], ['IMPL-2', 'Analyze', 'related'], ['ABC-108', 'Design', undefined]]);
  assert.equal('kind' in got.subtasks[2]!, false, 'plain sub-tasks carry no kind property');
});

test('hasImplementContext: the index implementKey must equal the linked implement key', () => {
  assert.equal(hasImplementContext({ implementKey: 'IMPL-1' }, 'IMPL-1'), true);
  assert.equal(hasImplementContext({ implementKey: 'IMPL-2' }, 'IMPL-1'), false, 'another key');
  assert.equal(hasImplementContext({}, 'IMPL-1'), false, 'index without implementKey');
  assert.equal(hasImplementContext(null, 'IMPL-1'), false, 'no index');
  assert.equal(hasImplementContext(undefined, 'IMPL-1'), false, 'undefined index');
});

test('gatherContext: an implement-marked entry keeps implement: true on success and error; other entries have no implement property', async () => {
  const tracker = {
    getIssueContext: async (key: string) => {
      if (key === 'IMPL-9') throw new Error('Hết hạn token');
      return { description: `d ${key}`, comments: [] };
    },
  };
  const got = await gatherContext({ tracker, docs: docsOf() }, 'RV-1', [
    { key: 'IMPL-1', label: 'Implement task', kind: 'related', implement: true },
    { key: 'IMPL-2', label: 'Analyze', kind: 'related' },
    { key: 'IMPL-9', label: 'Implement task', kind: 'related', implement: true },
  ]);
  assert.equal(got.subtasks[0]!.implement, true);
  assert.equal('implement' in got.subtasks[1]!, false, 'plain related entry carries no implement property');
  assert.equal(got.subtasks[2]!.error, 'Hết hạn token');
  assert.equal(got.subtasks[2]!.implement, true, 'the error branch keeps implement');
});

test('renderContext: a marked implement entry still renders the Related Implement task heading', () => {
  const [jira] = renderContext(data({
    subtasks: [{ key: 'IMPL-1', label: 'Implement task', kind: 'related', implement: true, description: 'd', comments: [], error: null }],
  }));
  assert.match(jira!.text, /## Related Implement task · IMPL-1\n/);
});

test('writeContext: the implement-marked subtask is recorded as implementKey in index.json', () => {
  const root = tmp();
  writeContext(root, 'RV-1', data({
    key: 'RV-1',
    subtasks: [
      { key: 'IMPL-2', label: 'Analyze', kind: 'related', description: 'a', comments: [], error: null },
      { key: 'IMPL-1', label: 'Implement task', kind: 'related', implement: true, description: 'i', comments: [], error: null },
    ],
  }));
  assert.equal(readIndex(root, 'RV-1')!.implementKey, 'IMPL-1');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'RV-1', 'index.json'), 'utf8')).implementKey, 'IMPL-1');
});

test('writeContext: the Related heading line in Jira description or comments does not set implementKey', () => {
  const root = tmp();
  const heading = '## Related Implement task · IMPL-1';
  writeContext(root, 'RV-1', data({
    key: 'RV-1',
    description: `Bản mô tả\n${heading}`,
    comments: [{ author: 'A', created: '2026-12-01T00:00:00Z', body: heading }],
    subtasks: [{ key: 'IMPL-2', label: 'Analyze', kind: 'related', description: heading, comments: [], error: null }],
  }));
  const index = readIndex(root, 'RV-1')!;
  assert.equal('implementKey' in index, false);
  assert.match(fs.readFileSync(path.join(root, 'RV-1', 'jira.md'), 'utf8'), /## Related Implement task · IMPL-1/);
});

test('renderContext: a related sub-task uses the Related heading; normal sub-tasks keep Sub-task', () => {
  const [jira] = renderContext(data({
    subtasks: [
      { key: 'IMPL-1', label: 'Implement task', kind: 'related', description: 'Mô tả implement', comments: [
        { author: 'A', created: '2026-11-30T09:00:00+07:00', body: 'ghi chú' },
      ], error: null },
      { key: 'IMPL-2', label: 'Analyze', kind: 'related', description: null, comments: [], error: 'Hết hạn token' },
      { key: 'ABC-108', label: 'Design', description: 'Mô tả design', comments: [], error: null },
    ],
  }));
  assert.match(jira!.text, /## Related Implement task · IMPL-1\n\n### Description\n\nMô tả implement\n\n### Comments\n\n#### A · 2026-11-30T09:00:00\+07:00\n\nghi chú/);
  assert.match(jira!.text, /## Related Analyze · IMPL-2\n\nKhông lấy được: Hết hạn token/);
  assert.match(jira!.text, /## Sub-task Design · ABC-108/);
  assert.doesNotMatch(jira!.text, /## Sub-task Implement task|## Sub-task Analyze/);
});

test('renderContext: sub-tasks get their own sections after the parent comments', () => {
  const [jira] = renderContext(data({
    comments: [{ author: 'P', created: '2026-11-30T09:00:00+07:00', body: 'của cha' }],
    subtasks: [
      { key: 'ABC-108', label: 'Design', description: 'Mô tả design', comments: [
        { author: 'B', created: '2026-11-30T11:00:00+07:00', body: 'sau' },
        { author: 'A', created: '2026-11-30T10:00:00+07:00', body: 'trước' },
      ], error: null },
      { key: 'ABC-109', label: 'Implement', description: null, comments: [], error: 'Hết hạn token' },
      { key: 'ABC-114', label: 'Self test', description: '', comments: [], error: null },
    ],
  }));
  assert.match(jira!.text, /## Comments\n\n### P · [^\n]+\n\ncủa cha\n\n## Sub-task Design · ABC-108\n\n### Description\n\nMô tả design\n\n### Comments\n\n#### A · 2026-11-30T10:00:00\+07:00\n\ntrước\n\n#### B · 2026-11-30T11:00:00\+07:00\n\nsau/);
  assert.match(jira!.text, /## Sub-task Implement · ABC-109\n\nKhông lấy được: Hết hạn token/);
  assert.doesNotMatch(jira!.text, /ABC-109\n\n### Description/);
  assert.match(jira!.text, /## Sub-task Self test · ABC-114\n\n### Description\n\n\(không có mô tả\)\n\n### Comments\n\n\(không có comment\)/);
});

test('renderContext: without sub-tasks the text is unchanged', () => {
  const plain = renderContext(data({ comments: [{ author: 'A', created: '2026-11-30T09:00:00+07:00', body: 'x' }] }))[0]!.text;
  const same = renderContext(data({ comments: [{ author: 'A', created: '2026-11-30T09:00:00+07:00', body: 'x' }], subtasks: [] }))[0]!.text;
  assert.equal(same, plain);
  assert.doesNotMatch(plain, /Sub-task/);
});

test('renderContext: the page note counts the merged pages', () => {
  const pages = Array.from({ length: 31 }, (_, i) => ({ title: `Trang ${i + 1}`, url: `u${i}`, content: 'c' }));
  const [jira] = renderContext(data({ pages, subtasks: [{ key: 'ABC-109', label: 'Implement', description: 'd', comments: [], error: null }] }));
  assert.match(jira!.text, /## Sub-task Implement · ABC-109[\s\S]*## Ghi chú[\s\S]*31/);
});
