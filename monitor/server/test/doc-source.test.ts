import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { docsConfigFromEnv } from '../src/config.ts';
import { ServiceError } from '../src/ports/errors.ts';
import { confluenceRestAdapter } from '../src/services/doc-source/confluence-rest.ts';
import { noneDocSource } from '../src/services/doc-source/none.ts';
import { scriptDocSource } from '../src/services/doc-source/script.ts';

const cfg = { base: 'https://acme.atlassian.net/', email: 'me@acme.com', token: 't0k' };
const isServiceError = (code: string) => (e: unknown): boolean => e instanceof ServiceError && e.code === code;

interface Call { url: string; opts: { headers: Record<string, string> } }
interface Reply { ok: boolean; status: number; statusText?: string; json: () => Promise<unknown> }

function stubFetch(routes: [RegExp, () => unknown][]): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, opts: Call['opts']) => {
    calls.push({ url, opts });
    const hit = routes.find(([re]) => re.test(url));
    if (!hit) return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
    return { ok: true, status: 200, json: async () => hit[1]() };
  }) as unknown as typeof fetch;
  return calls;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-source-test-'));
let seq = 0;
function script(body: string): string {
  const file = path.join(dir, `fixture-${seq++}.js`);
  fs.writeFileSync(file, body);
  return `node "${file}"`;
}

test('confluence-rest canRead: same origin and a /wiki/ path; another host or path is refused', () => {
  const docs = confluenceRestAdapter(cfg);
  assert.equal(docs.canRead('https://acme.atlassian.net/wiki/spaces/A/pages/123/Title'), true);
  assert.equal(docs.canRead('https://acme.atlassian.net/wiki/x/AbC'), true);
  assert.equal(docs.canRead('https://evil.example/wiki/spaces/X/pages/1'), false);
  assert.equal(docs.canRead('https://acme.atlassian.net/browse/ABC-1'), false);
  assert.equal(docs.canRead('not a url'), false);
});

test('confluence-rest getPage: reads one page with the Confluence auth and decodes storage HTML', async () => {
  const page = 'https://acme.atlassian.net/wiki/spaces/A/pages/123/Title';
  const calls = stubFetch([
    [/\/wiki\/rest\/api\/content\/123\?expand=body\.storage/, () => ({ title: 'Đặc tả', body: { storage: { value: '<p>a&amp;b</p><p>c</p>' } } })],
    [/\/wiki\/rest\/api\/content\/5\?expand=body\.storage/, () => ({})],
  ]);
  const got = await confluenceRestAdapter(cfg).getPage(page);
  assert.deepEqual(got, { title: 'Đặc tả', markdown: 'a&b\nc' });
  assert.equal(calls[0]!.url, 'https://acme.atlassian.net/wiki/rest/api/content/123?expand=body.storage');
  assert.equal(calls[0]!.opts.headers.Authorization, 'Basic ' + Buffer.from('me@acme.com:t0k').toString('base64'));
  assert.equal((await confluenceRestAdapter(cfg).getPage('https://acme.atlassian.net/wiki/spaces/A/pages/5')).title, null);
});

test('confluence-rest getPage: a missing page id, a foreign host and an HTTP error throw ServiceError', async () => {
  stubFetch([]);
  const docs = confluenceRestAdapter(cfg);
  await assert.rejects(docs.getPage('https://acme.atlassian.net/wiki/spaces/A/overview'), isServiceError('not-found'));
  await assert.rejects(docs.getPage('https://evil.example/wiki/spaces/X/pages/1'), isServiceError('unsupported'));
  await assert.rejects(docs.getPage('https://acme.atlassian.net/wiki/spaces/A/pages/999/Gone'), (e: unknown) =>
    e instanceof ServiceError && e.code === 'not-found' && /Confluence 404/.test(e.message));
});

test('confluence-rest config: missing variables name the CONFLUENCE_* var, never JIRA_*', () => {
  assert.throws(() => confluenceRestAdapter({ base: cfg.base, email: cfg.email }), /CONFLUENCE_TOKEN/);
  assert.throws(() => confluenceRestAdapter({}), /CONFLUENCE_BASE_URL/);
});

test('docs config: DOCS defaults to confluence-rest for a rest tracker, with CONFLUENCE_* falling back to JIRA_*', () => {
  const rest = docsConfigFromEnv({ JIRA_ADAPTER: 'rest', JIRA_BASE_URL: 'https://jira.example', JIRA_EMAIL: 'a@b.c', JIRA_TOKEN: 'j' });
  assert.deepEqual(rest, { kind: 'confluence-rest', base: 'https://jira.example', email: 'a@b.c', token: 'j' });
  assert.deepEqual(
    docsConfigFromEnv({ JIRA_ADAPTER: 'rest', JIRA_BASE_URL: 'https://jira.example', CONFLUENCE_BASE_URL: 'https://docs.example', JIRA_EMAIL: 'a@b.c', JIRA_TOKEN: 'j', CONFLUENCE_TOKEN: 'c' }),
    { kind: 'confluence-rest', base: 'https://docs.example', email: 'a@b.c', token: 'c' },
  );
});

test('docs config: DOCS defaults to script when DOCS_SCRIPT_PAGE is set, else none', () => {
  assert.deepEqual(docsConfigFromEnv({ DOCS_SCRIPT_PAGE: 'node page.js' }), { kind: 'script', page: 'node page.js', timeoutMs: 60000 });
  assert.deepEqual(docsConfigFromEnv({}), { kind: 'none' });
  assert.deepEqual(docsConfigFromEnv({ DOCS: 'none', DOCS_SCRIPT_PAGE: 'node page.js' }), { kind: 'none' });
  assert.throws(() => docsConfigFromEnv({ DOCS: 'wiki' }), /DOCS không hợp lệ/);
});

test('doc script canRead: any http(s) URL, nothing else', () => {
  const docs = scriptDocSource({ page: 'x', timeoutMs: 1000 });
  assert.equal(docs.canRead('https://example.com/a'), true);
  assert.equal(docs.canRead('http://example.com/a'), true);
  assert.equal(docs.canRead('ftp://example.com/a'), false);
  assert.equal(docs.canRead('nope'), false);
});

test('doc script getPage: sends {url} on stdin and returns title + markdown', async () => {
  const seen = path.join(dir, `page-stdin-${seq++}.json`);
  const cmd = script(`require('fs').writeFileSync(${JSON.stringify(seen)}, require('fs').readFileSync(0, 'utf8'));
    process.stdout.write(JSON.stringify({ title: 'Đặc tả', markdown: '# Nội dung' }));`);
  const got = await scriptDocSource({ page: cmd, timeoutMs: 5000 }).getPage('https://x/1');
  assert.deepEqual(got, { title: 'Đặc tả', markdown: '# Nội dung' });
  assert.deepEqual(JSON.parse(fs.readFileSync(seen, 'utf8')), { url: 'https://x/1' });
  const nullTitle = script(`process.stdout.write(JSON.stringify({ title: null, markdown: 'x' }));`);
  assert.deepEqual(await scriptDocSource({ page: nullTitle, timeoutMs: 5000 }).getPage('u'), { title: null, markdown: 'x' });
});

test('doc script getPage: bad output is ServiceError bad-output', async () => {
  const docs = (body: string) => scriptDocSource({ page: script(body), timeoutMs: 5000 });
  await assert.rejects(docs(`process.stdout.write('hello');`).getPage('u'), isServiceError('bad-output'));
  await assert.rejects(docs(`process.stdout.write('{"title":5,"markdown":""}');`).getPage('u'), isServiceError('bad-output'));
  await assert.rejects(docs(`process.stdout.write('{"title":"x"}');`).getPage('u'), isServiceError('bad-output'));
});

test('doc script getPage: timeout and a non-zero exit are ServiceError', async () => {
  const slow = script(`setTimeout(() => {}, 10000);`);
  await assert.rejects(scriptDocSource({ page: slow, timeoutMs: 300 }).getPage('u'), (e: unknown) =>
    e instanceof ServiceError && e.code === 'timeout' && e.message === 'Script quá 0.3 giây, đã dừng');
  const bad = script(`process.stderr.write('debug\\nKhông có quyền đọc\\n'); process.exit(1);`);
  await assert.rejects(scriptDocSource({ page: bad, timeoutMs: 5000 }).getPage('u'), (e: unknown) =>
    e instanceof ServiceError && e.code === 'failed' && e.message === 'Không có quyền đọc');
});

test('doc script getPage: no DOCS_SCRIPT_PAGE is an unsupported ServiceError', async () => {
  await assert.rejects(scriptDocSource({ timeoutMs: 1000 }).getPage('u'), isServiceError('unsupported'));
});

test('none DocSource: reads nothing and refuses a page', async () => {
  const docs = noneDocSource();
  assert.equal(docs.kind, 'none');
  assert.equal(docs.canRead('https://x/wiki/1'), false);
  await assert.rejects(docs.getPage('https://x/wiki/1'), isServiceError('unsupported'));
});
