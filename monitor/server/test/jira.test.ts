import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { restAdapter, mockAdapter, adapterFromEnv, toRaw } from '../src/jira/index.ts';
import { classify } from '../src/board/board.ts';
import type { AgentAdapter } from '../src/jira/agent.ts';

const cfg = { base: 'https://acme.atlassian.net/', email: 'me@acme.com', token: 't0k', boardId: '42' };
const issue = (key: string, summary: string, subtask: boolean, cat: string) => ({
  key, fields: { summary, issuetype: { subtask }, status: { statusCategory: { key: cat } }, parent: subtask ? { key: 'ABC-1' } : undefined },
});

interface Call { url: string; opts: { method?: string; headers: Record<string, string>; body?: string } }
interface Reply { ok: boolean; status: number; statusText?: string; json: () => Promise<unknown> }

// Replaces the global fetch with a fake that receives the arguments the adapter passes.
function fakeFetch(fn: (url: string, opts: Call['opts']) => Promise<Reply>): void {
  globalThis.fetch = fn as unknown as typeof fetch;
}

function stubFetch(routes: [RegExp, (url: string) => unknown][]): Call[] {
  const calls: Call[] = [];
  fakeFetch(async (url, opts) => {
    calls.push({ url, opts });
    const hit = routes.find(([re]) => re.test(url));
    if (!hit) return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
    return { ok: true, status: 200, json: async () => hit[1]!(url) };
  });
  return calls;
}

test('rest adapter: active sprint, paginated issues, raw mapping, basic auth', async () => {
  const page = (url: string) => (/startAt=0/.test(url)
    ? { total: 101, issues: Array.from({ length: 100 }, (_, i) => issue(`ABC-${i + 1}`, `Task ${i + 1}`, false, 'new')) }
    : { total: 101, issues: [issue('ABC-200', 'Review Implement — ABC-9', true, 'indeterminate')] });
  const calls = stubFetch([
    [/\/board\/42\/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'Sprint 48', startDate: '2026-11-30', endDate: '2026-12-06' }] })],
    [/\/sprint\/7\/issue/, page],
  ]);
  const { sprint, issues } = await restAdapter(cfg).getSprint();
  assert.equal(sprint!.name, 'Sprint 48');
  assert.equal(issues.length, 101);
  const review = issues.find((i) => i.key === 'ABC-200')!;
  assert.deepEqual(review, { key: 'ABC-200', summary: 'Review Implement — ABC-9', subtask: true, statusCategory: 'indeterminate', parentKey: 'ABC-1', url: 'https://acme.atlassian.net/browse/ABC-200', description: null, oe: null, remaining: null, logged: null, loggedTotal: null, due: null, start: null });
  assert.equal(classify(review), 'review');
  assert.equal(calls[0]!.opts.headers.Authorization!, 'Basic ' + Buffer.from('me@acme.com:t0k').toString('base64'));
  assert.match(calls[1]!.url!, /jql=assignee%20%3D%20currentUser\(\)/);
});

test('rest adapter: time fields fetched and mapped, custom start field', async () => {
  const timed = (startField: string) => ({
    total: 1,
    issues: [{ key: 'ABC-1', fields: { summary: 'T', status: { statusCategory: { key: 'indeterminate' } }, timeoriginalestimate: 28800, timeestimate: 0, timespent: 3600, duedate: '2026-12-03', [startField]: '2026-11-30' } }],
  });
  const routes = (startField: string): [RegExp, (url: string) => unknown][] => [
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S' }] })],
    [/\/sprint\/7\/issue/, () => timed(startField)],
  ];
  let calls = stubFetch(routes('customfield_10015'));
  let { issues } = await restAdapter(cfg).getSprint();
  assert.deepEqual([issues[0]!.oe, issues[0]!.remaining, issues[0]!.logged, issues[0]!.due, issues[0]!.start], [28800, 0, 3600, '2026-12-03', '2026-11-30'], 'timeestimate 0 stays 0');
  assert.equal(issues[0]!.loggedTotal, 3600, 'no aggregatetimespent → timespent');
  for (const f of ['timeoriginalestimate', 'timeestimate', 'timespent', 'aggregatetimespent', 'duedate', 'customfield_10015']) assert.match(calls[1]!.url!, new RegExp(`[,=]${f}[,&]`));

  calls = stubFetch(routes('customfield_99'));
  ({ issues } = await restAdapter({ ...cfg, startField: 'customfield_99' }).getSprint());
  assert.equal(issues[0]!.start, '2026-11-30', 'custom start field is read, not only fetched');
  assert.match(calls[1]!.url!, /customfield_99/);

  calls = stubFetch(routes('customfield_77'));
  const env = { JIRA_ADAPTER: 'rest', JIRA_BASE_URL: cfg.base, JIRA_EMAIL: cfg.email, JIRA_TOKEN: cfg.token, JIRA_BOARD_ID: cfg.boardId, JIRA_START_FIELD: 'customfield_77' };
  ({ issues } = await adapterFromEnv(env).getSprint());
  assert.match(calls[1]!.url!, /customfield_77/);
  assert.equal(issues[0]!.start, '2026-11-30');
});

test('rest adapter: no active sprint and HTTP errors', async () => {
  stubFetch([[/sprint\?state=active/, () => ({ values: [] })]]);
  assert.deepEqual(await restAdapter(cfg).getSprint(), { sprint: null, issues: [] });
  stubFetch([]);
  await assert.rejects(restAdapter(cfg).getSprint(), /Jira 404/);
});

test('toRaw: loggedTotal = aggregatetimespent (incl. subtasks), else timespent (WM-20)', () => {
  assert.equal(toRaw({ key: 'A-1', fields: { timespent: 0, aggregatetimespent: 7200 } }, '').loggedTotal, 7200);
  assert.equal(toRaw({ key: 'A-1', fields: { timespent: 3600 } }, '').loggedTotal, 3600);
  assert.equal(toRaw({ key: 'A-1', fields: {} }, '').loggedTotal, null);
});

test('rest logWork: URL, method, headers, body, ADF comment, errors (WM-20, stubbed fetch)', async () => {
  const calls: Call[] = [];
  let reply: Reply = { ok: true, status: 201, json: async () => ({}) };
  fakeFetch(async (url, opts) => { calls.push({ url, opts }); return reply; });
  const jira = restAdapter(cfg);
  const started = '2026-11-25T09:00:00.000+0700';

  await jira.logWork('ABC-1', { minutes: 90, started, comment: 'did it', remainingMinutes: 0 });
  assert.equal(calls[0]!.url, 'https://acme.atlassian.net/rest/api/3/issue/ABC-1/worklog?adjustEstimate=new&newEstimate=0m');
  assert.equal(calls[0]!.opts.method, 'POST');
  assert.equal(calls[0]!.opts.headers['Content-Type'], 'application/json');
  assert.match(calls[0]!.opts.headers.Authorization!, /^Basic /);
  assert.deepEqual(JSON.parse(calls[0]!.opts.body!), {
    timeSpent: '90m', started,
    comment: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'did it' }] }] },
  });

  await jira.logWork('ABC-1', { minutes: 30, started, comment: '', remainingMinutes: null });
  assert.match(calls[1]!.url!, /\/worklog\?adjustEstimate=auto$/);
  assert.equal('comment' in JSON.parse(calls[1]!.opts.body!), false, 'empty comment → no comment key');

  reply = { ok: false, status: 400, statusText: 'Bad Request', json: async () => ({ errorMessages: ['Worklog must not be null'], errors: {} }) };
  await assert.rejects(jira.logWork('ABC-1', { minutes: 30, started }), /Jira 400 Bad Request — Worklog must not be null/);
  reply = { ok: false, status: 400, statusText: 'Bad Request', json: async () => ({ errorMessages: [], errors: { timeLogged: 'Invalid time' } }) };
  await assert.rejects(jira.logWork('ABC-1', { minutes: 30, started }), /Invalid time/);
  reply = { ok: false, status: 403, statusText: 'Forbidden', json: async () => { throw new Error('not json'); } };
  await assert.rejects(jira.logWork('ABC-1', { minutes: 30, started }), /Jira 403 Forbidden — \/rest\/api\/3\/issue\/ABC-1\/worklog/);
});

test('mock logWork: in-memory overlay, new / auto, sprint.json untouched (WM-20)', async () => {
  const file = fileURLToPath(new URL('../../mock/sprint.json', import.meta.url));
  const before = fs.readFileSync(file);
  const jira = mockAdapter();
  const get = async (key: string) => (await jira.getSprint()).issues.find((i) => i.key === key);

  await jira.logWork('ABC-101', { minutes: 60, remainingMinutes: null }); // auto: 10800 − 3600
  assert.deepEqual([(await get('ABC-101'))!.logged, (await get('ABC-101'))!.remaining], [21600 + 3600, 7200]);
  await jira.logWork('ABC-101', { minutes: 30, remainingMinutes: 240 }); // new
  await jira.logWork('ABC-101', { minutes: 30, remainingMinutes: null }); // auto after new
  assert.deepEqual([(await get('ABC-101'))!.logged, (await get('ABC-101'))!.remaining], [21600 + 7200, 240 * 60 - 1800]);

  await jira.logWork('ABC-105', { minutes: 90, remainingMinutes: null });
  assert.deepEqual([(await get('ABC-105'))!.logged, (await get('ABC-105'))!.remaining], [5400, 0], 'auto floors at 0');
  await jira.logWork('ABC-110', { minutes: 15, remainingMinutes: null });
  assert.deepEqual([(await get('ABC-110'))!.logged, (await get('ABC-110'))!.remaining], [900, null], 'auto keeps null');

  assert.equal((await mockAdapter().getSprint()).issues.find((i) => i.key === 'ABC-101')!.logged, 21600, 'another adapter has no overlay');
  assert.ok(fs.readFileSync(file).equals(before), 'sprint.json bytes unchanged');
});

test('adapter selection and missing config', () => {
  assert.equal(adapterFromEnv({}).name, 'mock');
  assert.throws(() => adapterFromEnv({ JIRA_ADAPTER: 'rest', JIRA_BASE_URL: 'x' }), /JIRA_EMAIL/);
});

test('script adapter: a bad JIRA_SCRIPT_TIMEOUT_SECONDS falls back to 60 s, not an instant timeout', async () => {
  // A 0.3 s script must succeed: with NaN ms the timer would fire at once and reject.
  // Node instead of `sleep`: the script runs through the OS shell, and Windows cmd.exe has no sleep binary.
  const sprint = `"${process.execPath}" -e "setTimeout(()=>process.stdout.write(JSON.stringify({issues:[]})),300)"`;
  for (const bad of ['abc', '0', '-5']) {
    const adapter = adapterFromEnv({ JIRA_ADAPTER: 'script', JIRA_SCRIPT_SPRINT: sprint, JIRA_SCRIPT_TIMEOUT_SECONDS: bad });
    const data = await adapter.getSprint();
    assert.deepEqual(data.issues, [], `timeout ${bad}`);
  }
});

test('rest transition: picks the first transition whose target is in the category, POSTs its id', async () => {
  const transitions = [
    { id: '11', to: { statusCategory: { key: 'new' } } },
    { id: '21', to: { statusCategory: { key: 'indeterminate' } } },
    { id: '31', to: { statusCategory: { key: 'done' } } },
    { id: '32', to: { statusCategory: { key: 'done' } } },
  ];
  const calls = stubFetch([[/\/rest\/api\/3\/issue\/ABC-1\/transitions$/, () => ({ transitions })]]);
  await restAdapter(cfg).transition('ABC-1', 'done');
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.url, 'https://acme.atlassian.net/rest/api/3/issue/ABC-1/transitions');
  assert.equal(calls[1]!.opts.method, 'POST');
  assert.deepEqual(JSON.parse(calls[1]!.opts.body!), { transition: { id: '31' } });
  const calls2 = stubFetch([[/transitions$/, () => ({ transitions })]]);
  await restAdapter(cfg).transition('ABC-1', 'indeterminate');
  assert.deepEqual(JSON.parse(calls2[1]!.opts.body!), { transition: { id: '21' } });
});

test('rest transition: no transition into that category -> Error, nothing POSTed; key is URL-encoded', async () => {
  const calls = stubFetch([[/transitions$/, () => ({ transitions: [{ id: '11', to: { statusCategory: { key: 'new' } } }] })]]);
  await assert.rejects(restAdapter(cfg).transition('ABC-1', 'done'), /Không có transition sang Done cho ABC-1/);
  assert.equal(calls.length, 1, 'only the GET');
  await assert.rejects(restAdapter(cfg).transition('ABC-1', 'indeterminate'), /Không có transition sang In Progress/);
  const enc = stubFetch([[/transitions$/, () => ({ transitions: [{ id: '5', to: { statusCategory: { key: 'done' } } }] })]]);
  await restAdapter(cfg).transition('AB C/1', 'done');
  assert.equal(enc[0]!.url, 'https://acme.atlassian.net/rest/api/3/issue/AB%20C%2F1/transitions');
});

test('mock transition: the new statusCategory shows on the next getSprint (in memory only)', async () => {
  const adapter = mockAdapter();
  const before = (await adapter.getSprint()).issues.find((i) => i.key === 'ABC-109')!.statusCategory;
  assert.equal(before, 'indeterminate');
  await adapter.transition('ABC-109', 'done');
  assert.equal((await adapter.getSprint()).issues.find((i) => i.key === 'ABC-109')!.statusCategory, 'done');
  assert.equal((await mockAdapter().getSprint()).issues.find((i) => i.key === 'ABC-109')!.statusCategory, 'indeterminate', 'a new adapter starts from the file');
});

test('mock getContext: ABC-101 has a description link, 2 comments and 2 pages (one with an error)', async () => {
  const ctx = await mockAdapter().getContext!('ABC-101');
  assert.match(ctx.description!, /https:\/\/example\.atlassian\.net\/wiki\/spaces\/ABC\/pages\/101/);
  assert.equal(ctx.comments.length, 2);
  assert.equal(ctx.pages.length, 2);
  const ok = ctx.pages.find((p) => p.title === 'Đặc tả luồng đăng nhập')!;
  assert.match(ok.content!, /CONTEXT_PAGE_MARKER/);
  assert.match(ok.content!, /```mermaid/);
  const locked = ctx.pages.find((p) => p.title === 'Trang bị khoá')!;
  assert.deepEqual({ content: locked.content, error: locked.error }, { content: null, error: 'Không có quyền đọc' });
  assert.deepEqual(await mockAdapter().getContext!('ABC-999'), { description: '', comments: [], pages: [] });
});

test('rest getContext: wiki description and comment give one page from the Confluence REST API', async () => {
  const page = 'https://acme.atlassian.net/wiki/spaces/A/pages/123/Title';
  const calls = stubFetch([
    [/\/rest\/api\/2\/issue\/ABC-1\?fields=description,comment/, () => ({
      fields: { description: `BA: ${page}`, comment: { comments: [{ author: { displayName: 'Ann' }, created: '2026-11-30T09:00:00+07:00', body: `see ${page}` }] } },
    })],
    [/\/wiki\/rest\/api\/content\/123\?expand=body\.storage/, () => ({ title: 'Đặc tả', body: { storage: { value: '<p>a&amp;b</p><p>c</p>' } } })],
  ]);
  const ctx = await restAdapter(cfg).getContext!('ABC-1');
  assert.equal(ctx.description, `BA: ${page}`);
  assert.deepEqual(ctx.comments, [{ author: 'Ann', created: '2026-11-30T09:00:00+07:00', body: `see ${page}` }]);
  assert.deepEqual(ctx.pages, [{ title: 'Đặc tả', url: page, content: 'a&b\nc' }]);
  assert.equal(calls[0]!.url, 'https://acme.atlassian.net/rest/api/2/issue/ABC-1?fields=description,comment');
  assert.equal(calls[1]!.url, 'https://acme.atlassian.net/wiki/rest/api/content/123?expand=body.storage');
  assert.equal(calls[1]!.opts.headers.Authorization!, 'Basic ' + Buffer.from('me@acme.com:t0k').toString('base64'));
});

test('rest getContext: a URL without a page id, or a failed page call, is kept with its error', async () => {
  const space = 'https://acme.atlassian.net/wiki/spaces/A/overview';
  const gone = 'https://acme.atlassian.net/wiki/spaces/A/pages/999/Gone';
  stubFetch([
    [/\/rest\/api\/2\/issue\/ABC-1\?/, () => ({ fields: { description: `${space} ${gone}`, comment: { comments: [] } } })],
  ]);
  const ctx = await restAdapter(cfg).getContext!('ABC-1');
  assert.equal(ctx.pages.length, 2);
  assert.equal(ctx.pages[0]!.url, space);
  assert.equal(ctx.pages[0]!.content, null);
  assert.ok(ctx.pages[0]!.error);
  assert.equal(ctx.pages[1]!.content, null);
  assert.match(ctx.pages[1]!.error!, /Confluence 404/);
});

test('rest getContext: a /wiki/ link on another host is never fetched, so the Jira auth never leaves the site', async () => {
  const own = 'https://acme.atlassian.net/wiki/spaces/A/pages/123/Title';
  const evil = 'https://evil.example/wiki/spaces/X/pages/1';
  const calls = stubFetch([
    [/\/rest\/api\/2\/issue\/ABC-1\?/, () => ({ fields: { description: `${own} ${evil}`, comment: { comments: [] } } })],
    [/\/wiki\/rest\/api\/content\/123/, () => ({ title: 'Own', body: { storage: { value: '<p>ok</p>' } } })],
  ]);
  const ctx = await restAdapter(cfg).getContext!('ABC-1');
  assert.equal(calls.some((c) => c.url.startsWith('https://evil.example/')), false, 'no fetch to the foreign host');
  assert.equal(calls.some((c) => c.url.includes('evil.example') && c.opts && c.opts.headers && c.opts.headers.Authorization), false);
  const foreign = ctx.pages.find((p) => p.url === evil);
  assert.deepEqual(foreign, { title: evil, url: evil, content: null, error: 'Trang ngoài site Jira — không đọc' });
  assert.equal(ctx.pages.find((p) => p.url === own)!.content, 'ok');
});

test('adapterFromEnv JIRA_ADAPTER=mcp builds the agent adapter (name stays agent) and needs the board id', () => {
  const a = adapterFromEnv({ JIRA_ADAPTER: 'mcp', JIRA_BASE_URL: 'https://acme.atlassian.net', JIRA_BOARD_ID: '34', JIRA_SPRINT_FILE: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wm-mcp-')), 'sprint.json') }) as AgentAdapter;
  assert.equal(a.name, 'agent');
  assert.equal(typeof a.sync, 'function');
  assert.deepEqual(a.agentAccess(), { via: 'tools', tools: [{ kind: 'mcp', server: 'atlassian', access: 'read' }], site: 'acme.atlassian.net' });
  assert.throws(() => adapterFromEnv({ JIRA_ADAPTER: 'mcp', JIRA_BASE_URL: 'https://acme.atlassian.net' }), /JIRA_BOARD_ID/);
});

test('agentAccess: rest and mock save the context files; JIRA_MCP_SERVER renames the MCP server', () => {
  assert.deepEqual(restAdapter(cfg).agentAccess(), { via: 'context-files' });
  assert.deepEqual(mockAdapter().agentAccess(), { via: 'context-files' });
  const mcp = adapterFromEnv({ JIRA_ADAPTER: 'mcp', JIRA_MCP_SERVER: 'company', JIRA_BASE_URL: 'https://acme.atlassian.net', JIRA_BOARD_ID: '34', JIRA_SPRINT_FILE: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wm-mcp-')), 'sprint.json') }) as AgentAdapter;
  assert.deepEqual(mcp.agentAccess(), { via: 'tools', tools: [{ kind: 'mcp', server: 'company', access: 'read' }], site: 'acme.atlassian.net' });
});
