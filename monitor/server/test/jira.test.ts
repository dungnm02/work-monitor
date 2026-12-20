import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { restAdapter, mockAdapter, adapterFromEnv, reviewJql, reviewSummaryTerm, toRaw } from '../src/jira/index.ts';
import { classify } from '../src/board/board.ts';
import { localDate, mondayOnOrBefore } from '../src/board/time.ts';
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
    [/\/search\/jql/, () => ({ issues: [], isLast: true })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const { sprint, issues } = await restAdapter(cfg).getSprint();
  assert.equal(sprint!.name, 'Sprint 48');
  assert.equal(issues.length, 101);
  const review = issues.find((i) => i.key === 'ABC-200')!;
  assert.deepEqual(review, { key: 'ABC-200', summary: 'Review Implement — ABC-9', subtask: true, statusCategory: 'indeterminate', parentKey: 'ABC-1', url: 'https://acme.atlassian.net/browse/ABC-200', description: null, links: [], oe: null, remaining: null, logged: null, loggedTotal: null, due: null, start: null });
  assert.equal(classify(review), 'review');
  assert.equal(calls[0]!.opts.headers.Authorization!, 'Basic ' + Buffer.from('me@acme.com:t0k').toString('base64'));
  assert.match(calls[1]!.url!, /jql=assignee%20%3D%20currentUser\(\)/);
  assert.match(calls[1]!.url!, /fields=[^&]*issuelinks/, 'the sprint query asks for issuelinks');
});

test('rest adapter: time fields fetched and mapped, custom start field', async () => {
  const timed = (startField: string) => ({
    total: 1,
    issues: [{ key: 'ABC-1', fields: { summary: 'T', status: { statusCategory: { key: 'indeterminate' } }, timeoriginalestimate: 28800, timeestimate: 0, timespent: 3600, duedate: '2026-12-03', [startField]: '2026-11-30' } }],
  });
  const routes = (startField: string): [RegExp, (url: string) => unknown][] => [
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S' }] })],
    [/\/sprint\/7\/issue/, () => timed(startField)],
    [/\/search\/jql/, () => ({ issues: [], isLast: true })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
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
  const env = { TRACKER: 'rest', JIRA_BASE_URL: cfg.base, JIRA_EMAIL: cfg.email, JIRA_TOKEN: cfg.token, JIRA_BOARD_ID: cfg.boardId, JIRA_START_FIELD: 'customfield_77' };
  ({ issues } = await adapterFromEnv(env).getSprint());
  assert.match(calls[1]!.url!, /customfield_77/);
  assert.equal(issues[0]!.start, '2026-11-30');
});

test('rest getSprint: myWorklogs = my worklogs since local Monday; other authors and older worklogs ignored', async () => {
  const monday = mondayOnOrBefore(localDate(new Date()));
  const since = new Date(`${monday}T00:00:00`).getTime();
  const mine = new Date(since + 3 * 3600e3).toISOString();
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S' }] })],
    [/\/sprint\/7\/issue/, () => ({ total: 1, issues: [issue('ABC-1', 'T', false, 'indeterminate')] })],
    [/\/search\/jql/, () => ({ issues: [], isLast: true })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({
      total: 3,
      worklogs: [
        { author: { accountId: 'me' }, started: mine, timeSpentSeconds: 7200, comment: 'did it' },
        { author: { accountId: 'other' }, started: mine, timeSpentSeconds: 3600, comment: 'not mine' },
        { author: { accountId: 'me' }, started: new Date(since - 3600e3).toISOString(), timeSpentSeconds: 600 },
      ],
    })],
  ]);
  const { issues } = await restAdapter(cfg).getSprint();
  assert.deepEqual(issues[0]!.myWorklogs, [{ started: mine, minutes: 120, comment: 'did it' }]);
  const worklogUrls = calls.filter((c) => c.url.includes('/worklog?')).map((c) => c.url);
  assert.deepEqual(worklogUrls, [`https://acme.atlassian.net/rest/api/3/issue/ABC-1/worklog?startedAfter=${since}&startAt=0&maxResults=100`]);
  assert.equal(calls.filter((c) => c.url.endsWith('/myself')).length, 1, 'one /myself for the read');
});

test('rest getSprint: at most 4 worklog reads in flight', async () => {
  const issues = Array.from({ length: 9 }, (_, i) => issue(`ABC-${i + 1}`, `T${i + 1}`, false, 'new'));
  let inFlight = 0;
  let peak = 0;
  fakeFetch(async (url, opts) => {
    if (url.includes('/worklog?')) {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return { ok: true, status: 200, json: async () => ({ worklogs: [], total: 0 }) };
    }
    const body = /\/myself$/.test(url) ? { accountId: 'me' } : /sprint\?state=active/.test(url) ? { values: [{ id: 7, name: 'S' }] } : { total: 9, issues };
    return { ok: true, status: 200, json: async () => body };
  });
  await restAdapter(cfg).getSprint();
  assert.ok(peak > 1, 'reads run in parallel');
  assert.ok(peak <= 4, `peak ${peak} > 4`);
});

test('rest adapter: no active sprint and HTTP errors', async () => {
  stubFetch([[/sprint\?state=active/, () => ({ values: [] })], [/\/search\/jql/, () => ({ issues: [], isLast: true })]]);
  assert.deepEqual(await restAdapter(cfg).getSprint(), { sprint: null, issues: [] });
  stubFetch([]);
  await assert.rejects(restAdapter(cfg).getSprint(), /Jira 404/);
});

// A review sub-task as the search result carries it: its parent with summary and status category (docs/13 §4).
const reviewSub = (key: string, parent: { key: string; summary: string; cat: string }) => ({
  key,
  fields: {
    summary: `Review Design — ${key}`,
    issuetype: { subtask: true },
    status: { statusCategory: { key: 'new' } },
    parent: { key: parent.key, fields: { summary: parent.summary, status: { statusCategory: { key: parent.cat } } } },
  },
});

test('rest getSprint: review sub-tasks outside the sprint + their Review parent; dedupe; non-Review parent skipped', async () => {
  const reviewPage1 = {
    issues: [
      reviewSub('ABC-2', { key: 'ABC-1', summary: 'Task Implement', cat: 'indeterminate' }),
      reviewSub('ABC-300', { key: 'ABC-310', summary: 'Review Implement — ABC-9', cat: 'new' }),
      reviewSub('ABC-301', { key: 'ABC-320', summary: 'Task Implement X', cat: 'new' }),
    ],
    nextPageToken: 'T2',
    isLast: false,
  };
  const reviewPage2 = { issues: [reviewSub('ABC-302', { key: 'ABC-310', summary: 'Review Implement — ABC-9', cat: 'new' })], isLast: true };
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'Sprint 48', startDate: '2026-11-30T00:00:00.000+07:00', endDate: '2026-12-06T23:59:59.000+07:00' }] })],
    [/\/sprint\/7\/issue/, () => ({ total: 2, issues: [issue('ABC-1', 'Task', false, 'indeterminate'), issue('ABC-2', 'Review Design — ABC-2', true, 'indeterminate')] })],
    [/\/search\/jql/, (url) => (url.includes('nextPageToken=T2') ? reviewPage2 : reviewPage1)],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const { sprint, issues } = await restAdapter(cfg).getSprint();
  assert.equal(sprint!.name, 'Sprint 48');
  assert.deepEqual(issues.map((i) => i.key).sort(), ['ABC-1', 'ABC-2', 'ABC-300', 'ABC-301', 'ABC-302', 'ABC-310'], 'the sprint keys once, the outside review sub-tasks, the Review parent; not ABC-320');
  assert.deepEqual(issues.find((i) => i.key === 'ABC-310'), { key: 'ABC-310', summary: 'Review Implement — ABC-9', subtask: false, statusCategory: 'new', parentKey: null, url: 'https://acme.atlassian.net/browse/ABC-310' });
  assert.equal(classify(issues.find((i) => i.key === 'ABC-310')!), null, 'the Review parent is a container, not a card');
  assert.equal(classify(issues.find((i) => i.key === 'ABC-300')!), 'review');
  const searchUrls = calls.filter((c) => c.url.includes('/search/jql')).map((c) => decodeURIComponent(c.url));
  assert.equal(searchUrls.length, 2, 'paged with nextPageToken until isLast');
  assert.ok(searchUrls[0]!.includes('resolved >= "2026-11-30" OR updated >= "2026-11-30"'), 'sprint start date part in the JQL');
  assert.ok(searchUrls[1]!.includes('nextPageToken=T2'));
  assert.ok(searchUrls[0]!.includes('maxResults=100'));
  assert.ok(calls.filter((c) => c.url.includes('/worklog?')).some((c) => c.url.includes('/issue/ABC-300/worklog')), 'worklogs also read for the added issues');
});

test('rest getSprint: no active sprint still returns the open review sub-tasks', async () => {
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [] })],
    [/\/search\/jql/, () => ({ issues: [reviewSub('ABC-300', { key: 'ABC-310', summary: 'Review Implement — ABC-9', cat: 'new' })], isLast: true })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const { sprint, issues } = await restAdapter(cfg).getSprint();
  assert.equal(sprint, null);
  assert.deepEqual(issues.map((i) => i.key), ['ABC-300', 'ABC-310']);
  const jql = decodeURIComponent(calls.find((c) => c.url.includes('/search/jql'))!.url);
  assert.ok(jql.includes('statusCategory != Done'));
  assert.ok(!jql.includes('updated >='), 'no sprint start, so no Done-since clause');
});

test('rest getSprint: minimal Review parent links fetched; linked implement + sub-tasks go to related once', async () => {
  const parentLinks = { key: 'ABC-310', fields: { issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'ABC-9' } }] } };
  const impl = { key: 'ABC-9', fields: { summary: 'Implement feature', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } }, description: 'impl desc' } };
  const analyze = { key: 'ABC-901', fields: { summary: 'Analyze', issuetype: { subtask: true }, status: { statusCategory: { key: 'done' } }, description: 'analyze desc', parent: { key: 'ABC-9' } } };
  const design = { key: 'ABC-902', fields: { summary: 'Design', issuetype: { subtask: true }, status: { statusCategory: { key: 'new' } }, parent: { key: 'ABC-9' } } };
  const reviewSearch = {
    issues: [
      reviewSub('ABC-300', { key: 'ABC-310', summary: 'Review Implement — ABC-9', cat: 'new' }),
      reviewSub('ABC-301', { key: 'ABC-310', summary: 'Review Implement — ABC-9', cat: 'new' }),
    ],
    isLast: true,
  };
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'Sprint 49', startDate: '2026-11-30', endDate: '2026-12-06' }] })],
    [/\/sprint\/7\/issue/, () => ({ total: 0, issues: [] })],
    [/\/search\/jql/, (url) => {
      if (!url.includes('jql=parent%20%3D%20ABC-9')) return reviewSearch;
      return url.includes('nextPageToken=N2') ? { issues: [design], isLast: true } : { issues: [analyze], nextPageToken: 'N2', isLast: false };
    }],
    [/\/rest\/api\/3\/issue\/ABC-310\?fields=issuelinks/, () => parentLinks],
    [/\/rest\/api\/3\/issue\/ABC-9\?fields=/, () => impl],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const { issues, related } = await restAdapter(cfg).getSprint();
  assert.deepEqual(issues.map((i) => i.key).sort(), ['ABC-300', 'ABC-301', 'ABC-310']);
  assert.equal(classify(issues.find((i) => i.key === 'ABC-300')!), 'review');
  assert.deepEqual(issues.find((i) => i.key === 'ABC-310')!.links, [{ type: 'Relates', key: 'ABC-9' }]);
  assert.deepEqual(related!.map((i) => i.key), ['ABC-9', 'ABC-901', 'ABC-902']);
  assert.equal(related!.find((i) => i.key === 'ABC-901')!.description, 'analyze desc');
  assert.equal(related!.find((i) => i.key === 'ABC-901')!.subtask, true);
  assert.equal(calls.filter((c) => c.url.includes('/issue/ABC-310?fields=issuelinks')).length, 1, 'parent fetched once');
  assert.equal(calls.filter((c) => /\/issue\/ABC-9\?fields=/.test(c.url)).length, 1, 'implement fetched once');
  const childCalls = calls.filter((c) => c.url.includes('search/jql') && c.url.includes('jql=parent%20%3D%20ABC-9'));
  assert.equal(childCalls.length, 2, 'children search paged with nextPageToken');
  assert.match(childCalls[1]!.url!, /nextPageToken=N2/);
  assert.ok(decodeURIComponent(childCalls[0]!.url!).includes('jql=parent = ABC-9'));
  assert.equal(calls.some((c) => /issue\/(ABC-9|ABC-901|ABC-902)\/worklog/.test(c.url)), false, 'related never read for worklogs');
});

test('rest getSprint: absent Review parent is fetched full with links and only added when it is a Review container', async () => {
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S' }] })],
    [/\/sprint\/7\/issue/, () => ({ total: 1, issues: [{
      key: 'ABC-300',
      fields: { summary: 'Review Implement — ABC-9', issuetype: { subtask: true }, status: { statusCategory: { key: 'new' } }, parent: { key: 'ABC-310' } },
    }] })],
    [/\/search\/jql/, (url) => url.includes('jql=parent%20%3D%20ABC-9')
      ? { issues: [], isLast: true }
      : { issues: [], isLast: true }],
    [/\/rest\/api\/3\/issue\/ABC-310\?fields=summary,status,issuetype,parent,issuelinks/, () => ({
      key: 'ABC-310',
      fields: {
        summary: 'Review Implement — ABC-9',
        issuetype: { subtask: false },
        status: { statusCategory: { key: 'indeterminate' } },
        issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'ABC-9' } }],
      },
    })],
    [/\/rest\/api\/3\/issue\/ABC-9\?fields=/, () => ({ key: 'ABC-9', fields: { summary: 'Implement feature', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } } } })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const res = await restAdapter(cfg).getSprint();
  const parent = res.issues.find((i) => i.key === 'ABC-310')!;
  assert.equal(parent.summary, 'Review Implement — ABC-9');
  assert.equal(parent.subtask, false);
  assert.deepEqual(parent.links, [{ type: 'Relates', key: 'ABC-9' }]);
  assert.deepEqual(res.related!.map((i) => i.key), ['ABC-9']);
  assert.equal(calls.some((c) => c.url.includes('/issue/ABC-310?fields=issuelinks')), false, 'one full parent fetch, no links-only retry');
});

test('rest getSprint: Review parent in issues with empty links gets its links fetched', async () => {
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S', startDate: '2026-11-30', endDate: '2026-12-06' }] })],
    [/\/sprint\/7\/issue/, () => ({ total: 2, issues: [
      { key: 'ABC-310', fields: { summary: 'Review Implement — ABC-9', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } } } },
      { key: 'ABC-300', fields: { summary: 'Review Implement — ABC-9', issuetype: { subtask: true }, status: { statusCategory: { key: 'new' } }, parent: { key: 'ABC-310' } } },
    ] })],
    [/\/search\/jql/, (url) => url.includes('jql=parent%20%3D%20ABC-9')
      ? { issues: [], isLast: true }
      : { issues: [], isLast: true }],
    [/\/rest\/api\/3\/issue\/ABC-310\?fields=issuelinks/, () => ({ key: 'ABC-310', fields: { issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'ABC-9' } }] } })],
    [/\/rest\/api\/3\/issue\/ABC-9\?fields=/, () => ({ key: 'ABC-9', fields: { summary: 'Implement feature', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } } } })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const res = await restAdapter(cfg).getSprint();
  assert.equal(calls.filter((c) => c.url.includes('/issue/ABC-310?fields=issuelinks')).length, 1, 'empty-links parent is fetched');
  assert.deepEqual(res.issues.find((i) => i.key === 'ABC-310')!.links, [{ type: 'Relates', key: 'ABC-9' }]);
  assert.deepEqual(res.related!.map((i) => i.key), ['ABC-9']);
});

test('rest getSprint: full Review parent in the sprint keeps its links without another parent GET', async () => {
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S', startDate: '2026-11-30', endDate: '2026-12-06' }] })],
    [/\/sprint\/7\/issue/, () => ({ total: 2, issues: [
      { key: 'ABC-310', fields: { summary: 'Review Implement — ABC-9', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } }, issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'ABC-9' } }] } },
      { key: 'ABC-300', fields: { summary: 'Review Implement — ABC-9', issuetype: { subtask: true }, status: { statusCategory: { key: 'new' } }, parent: { key: 'ABC-310' } } },
    ] })],
    [/\/search\/jql/, () => ({ issues: [], isLast: true })],
    [/\/rest\/api\/3\/issue\/ABC-9\?fields=/, () => ({ key: 'ABC-9', fields: { summary: 'Implement feature', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } } } })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const res = await restAdapter(cfg).getSprint();
  assert.equal(calls.some((c) => c.url.includes('/issue/ABC-310?')), false, 'no extra parent fetch');
  assert.deepEqual(res.issues.find((i) => i.key === 'ABC-310')!.links, [{ type: 'Relates', key: 'ABC-9' }]);
  assert.deepEqual(res.related!.map((i) => i.key), ['ABC-9']);
});

test('rest getSprint: implement task and Analyze already in issues are not copied into related', async () => {
  const sprintIssues = [
    { key: 'ABC-9', fields: { summary: 'Implement feature', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } } } },
    { key: 'ABC-901', fields: { summary: 'Analyze', issuetype: { subtask: true }, status: { statusCategory: { key: 'done' } }, parent: { key: 'ABC-9' } } },
    { key: 'ABC-310', fields: { summary: 'Review Implement — ABC-9', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } }, issuelinks: [{ type: { name: 'Relates' }, inwardIssue: { key: 'ABC-9' } }] } },
    { key: 'ABC-300', fields: { summary: 'Review Implement — ABC-9', issuetype: { subtask: true }, status: { statusCategory: { key: 'new' } }, parent: { key: 'ABC-310' } } },
  ];
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S' }] })],
    [/\/sprint\/7\/issue/, () => ({ total: 4, issues: sprintIssues })],
    [/\/search\/jql/, (url) => url.includes('jql=parent%20%3D%20ABC-9')
      ? { issues: [{ key: 'ABC-901', fields: { summary: 'Analyze', issuetype: { subtask: true }, status: { statusCategory: { key: 'done' } }, parent: { key: 'ABC-9' } } }], isLast: true }
      : { issues: [], isLast: true }],
    [/\/rest\/api\/3\/issue\/ABC-9\?fields=/, () => ({ key: 'ABC-9', fields: { summary: 'Implement feature', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } } } })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const res = await restAdapter(cfg).getSprint();
  assert.equal(calls.some((c) => c.url.includes('/issue/ABC-310?')), false, 'parent already full with links');
  assert.equal(calls.some((c) => c.url.includes('/issue/ABC-9?fields=')), false, 'known implement task is not fetched');
  assert.ok(calls.some((c) => c.url.includes('jql=parent%20%3D%20ABC-9')), 'children search still runs');
  assert.equal(calls.filter((c) => c.url.includes('/issue/ABC-9?fields=')).length, 0, 'no implement fetch');
  assert.equal('related' in res, false, 'nothing new to put in related');
  assert.deepEqual(res.issues.map((i) => i.key), ['ABC-9', 'ABC-901', 'ABC-310', 'ABC-300']);
});

test('rest getSprint: a failing implement fetch does not fail the sprint read', async () => {
  stubFetch([
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S' }] })],
    [/\/sprint\/7\/issue/, () => ({ total: 0, issues: [] })],
    [/\/search\/jql/, (url) => url.includes('jql=parent%20%3D%20ABC-9')
      ? { issues: [], isLast: true }
      : { issues: [reviewSub('ABC-300', { key: 'ABC-310', summary: 'Review Implement — ABC-9', cat: 'new' })], isLast: true }],
    [/\/rest\/api\/3\/issue\/ABC-310\?fields=issuelinks/, () => ({ key: 'ABC-310', fields: { issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'ABC-9' } }] } })],
    [/\/rest\/api\/3\/issue\/ABC-9\?fields=/, () => { throw new Error('Jira 500 — boom'); }],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const res = await restAdapter(cfg).getSprint();
  assert.equal(res.sprint!.name, 'S');
  assert.deepEqual(res.issues.map((i) => i.key).sort(), ['ABC-300', 'ABC-310']);
  assert.equal('related' in res, false);
});

test('rest getSprint: the review sub-task own relates link is ignored; the parent link picks the implement task', async () => {
  const sub = {
    key: 'ABC-300',
    fields: {
      summary: 'Review Implement — ABC-9',
      issuetype: { subtask: true },
      status: { statusCategory: { key: 'new' } },
      parent: { key: 'ABC-310', fields: { summary: 'Review Implement — ABC-9', status: { statusCategory: { key: 'new' } } } },
      issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'ABC-WRONG' } }],
    },
  };
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S' }] })],
    [/\/sprint\/7\/issue/, () => ({ total: 0, issues: [] })],
    [/\/search\/jql/, (url) => url.includes('jql=parent%20%3D%20ABC-9')
      ? { issues: [], isLast: true }
      : { issues: [sub], isLast: true }],
    [/\/rest\/api\/3\/issue\/ABC-310\?fields=issuelinks/, () => ({ key: 'ABC-310', fields: { issuelinks: [{ type: { name: 'Relates' }, inwardIssue: { key: 'ABC-9' } }] } })],
    [/\/rest\/api\/3\/issue\/ABC-9\?fields=/, () => ({ key: 'ABC-9', fields: { summary: 'Implement feature', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } } } })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const res = await restAdapter(cfg).getSprint();
  assert.deepEqual(res.related!.map((i) => i.key), ['ABC-9']);
  assert.equal(calls.some((c) => c.url.includes('ABC-WRONG')), false, 'never fetches the sub-task own link');
  assert.deepEqual(res.issues.find((i) => i.key === 'ABC-300')!.links, [{ type: 'Relates', key: 'ABC-WRONG' }], 'sub-task own links still mapped');
});

test('rest getSprint: no active sprint still returns related from a review parent link', async () => {
  stubFetch([
    [/sprint\?state=active/, () => ({ values: [] })],
    [/\/search\/jql/, (url) => url.includes('jql=parent%20%3D%20ABC-9')
      ? { issues: [{ key: 'ABC-901', fields: { summary: 'Analyze', issuetype: { subtask: true }, status: { statusCategory: { key: 'done' } }, parent: { key: 'ABC-9' } } }], isLast: true }
      : { issues: [reviewSub('ABC-300', { key: 'ABC-310', summary: 'Review Implement — ABC-9', cat: 'new' })], isLast: true }],
    [/\/rest\/api\/3\/issue\/ABC-310\?fields=issuelinks/, () => ({ key: 'ABC-310', fields: { issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'ABC-9' } }] } })],
    [/\/rest\/api\/3\/issue\/ABC-9\?fields=/, () => ({ key: 'ABC-9', fields: { summary: 'Implement feature', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } } } })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const res = await restAdapter(cfg).getSprint();
  assert.equal(res.sprint, null);
  assert.deepEqual(res.issues.map((i) => i.key), ['ABC-300', 'ABC-310']);
  assert.deepEqual(res.related!.map((i) => i.key), ['ABC-9', 'ABC-901']);
});

test('rest getSprint: custom classify opts decide review/parent matching; parent links populate related', async () => {
  const subWithParent = reviewSub('ABC-300', { key: 'CR-310', summary: 'CR Soát A — ABC-9', cat: 'new' });
  const subNoParentFields = {
    key: 'ABC-301',
    fields: {
      summary: 'Soát mã — ABC-301',
      issuetype: { subtask: true },
      status: { statusCategory: { key: 'new' } },
      parent: { key: 'CR-320' },
    },
  };
  subWithParent.fields.summary = 'Soát mã — ABC-300';
  const parentLinks = { key: 'CR-310', fields: { issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'ABC-9' } }] } };
  const fullParent = { key: 'CR-320', fields: { summary: 'CR Soát B — ABC-8', issuetype: { subtask: false }, status: { statusCategory: { key: 'new' } }, issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'ABC-8' } }] } };
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S' }] })],
    [/\/sprint\/7\/issue/, () => ({ total: 0, issues: [] })],
    [/\/search\/jql/, (url) => (/jql=parent%20%3D%20ABC-(8|9)/.test(url) ? { issues: [], isLast: true } : { issues: [subWithParent, subNoParentFields], isLast: true })],
    [/\/rest\/api\/3\/issue\/CR-310\?fields=issuelinks/, () => parentLinks],
    [/\/rest\/api\/3\/issue\/CR-320\?fields=summary,status,issuetype,parent,issuelinks/, () => fullParent],
    [/\/rest\/api\/3\/issue\/ABC-(8|9)\?fields=/, (url) => ({ key: url.includes('ABC-8') ? 'ABC-8' : 'ABC-9', fields: { summary: 'Implement feature', issuetype: { subtask: false }, status: { statusCategory: { key: 'indeterminate' } } } })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const classifyOpts = { reviewRegex: /soát/i, parentReviewRegex: /^CR/i, excludeRegex: /fix/i };
  const res = await restAdapter({ ...cfg, classify: classifyOpts }).getSprint();
  assert.deepEqual(res.issues.map((i) => i.key).sort(), ['ABC-300', 'ABC-301', 'CR-310', 'CR-320']);
  assert.deepEqual(res.issues.find((i) => i.key === 'CR-310')!.links, [{ type: 'Relates', key: 'ABC-9' }]);
  assert.deepEqual(res.issues.find((i) => i.key === 'CR-320')!.links, [{ type: 'Relates', key: 'ABC-8' }]);
  assert.deepEqual(res.related!.map((i) => i.key).sort(), ['ABC-8', 'ABC-9']);
  assert.ok(calls.some((c) => c.url.includes('/issue/CR-310?fields=issuelinks')));
  assert.ok(calls.some((c) => c.url.includes('/issue/CR-320?fields=')));
});

test('reviewJql: default keeps the old query; a simple phrase becomes the summary term; a complex regex omits the clause', () => {
  assert.equal(reviewJql('2026-11-30'), 'assignee = currentUser() AND issuetype in subTaskIssueTypes() AND summary ~ "review" AND (statusCategory != Done OR resolved >= "2026-11-30" OR updated >= "2026-11-30")');
  assert.equal(reviewJql(null), 'assignee = currentUser() AND issuetype in subTaskIssueTypes() AND summary ~ "review" AND statusCategory != Done');
  assert.equal(reviewJql('2026-11-30', /\bsoát\b/i), 'assignee = currentUser() AND issuetype in subTaskIssueTypes() AND summary ~ "soát" AND (statusCategory != Done OR resolved >= "2026-11-30" OR updated >= "2026-11-30")');
  assert.equal(reviewJql(null, /(soát|CR)/i), 'assignee = currentUser() AND issuetype in subTaskIssueTypes() AND statusCategory != Done');
  assert.equal(reviewSummaryTerm(/^\breview\b$/i), 'review');
  assert.equal(reviewSummaryTerm(/\breview\b/i), 'review');
  assert.equal(reviewSummaryTerm(/\bsoát\b/i), 'soát');
  assert.equal(reviewSummaryTerm(/code review/i), 'code review');
  assert.equal(reviewSummaryTerm(/(soát|CR)/i), null);
  assert.equal(reviewSummaryTerm(/re\.iew/i), null);
  assert.equal(reviewSummaryTerm(/-foo/i), null);
  assert.equal(reviewSummaryTerm(/code_review/i), null);
  assert.equal(reviewSummaryTerm(/^\s*$/), null);
});

test('rest getSprint: with a summary term the search result is not filtered locally (Reviewer onboarding still added)', async () => {
  const sub = {
    key: 'ABC-300',
    fields: {
      summary: 'Reviewer onboarding',
      issuetype: { subtask: true },
      status: { statusCategory: { key: 'new' } },
      parent: { key: 'ABC-310', fields: { summary: 'Task Implement', status: { statusCategory: { key: 'new' } } } },
    },
  };
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [] })],
    [/\/search\/jql/, () => ({ issues: [sub], isLast: true })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const res = await restAdapter(cfg).getSprint();
  assert.deepEqual(res.issues.map((i) => i.key), ['ABC-300']);
  assert.equal(classify(res.issues[0]!), null, 'board classification still hides it from cards');
  const jql = decodeURIComponent(calls.find((c) => c.url.includes('/search/jql'))!.url);
  assert.ok(jql.includes('summary ~ "review"'), jql);
});

test('rest getSprint: a custom simple review regex puts its term in the outside-review JQL', async () => {
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [] })],
    [/\/search\/jql/, () => ({ issues: [], isLast: true })],
  ]);
  await restAdapter({ ...cfg, classify: { reviewRegex: /\bsoát\b/i, excludeRegex: /fix/i } }).getSprint();
  const jql = decodeURIComponent(calls.find((c) => c.url.includes('/search/jql'))!.url);
  assert.ok(jql.includes('summary ~ "soát"'), jql);
});

test('rest getSprint: a custom complex review regex omits the summary clause and keeps only matching sub-tasks', async () => {
  const sub = (key: string, summary: string, parentKey: string, parentSummary: string) => ({
    key,
    fields: {
      summary,
      issuetype: { subtask: true },
      status: { statusCategory: { key: 'new' } },
      parent: { key: parentKey, fields: { summary: parentSummary, status: { statusCategory: { key: 'new' } } } },
    },
  });
  const calls = stubFetch([
    [/sprint\?state=active/, () => ({ values: [] })],
    [/\/search\/jql/, () => ({
      issues: [
        sub('ABC-300', 'Soát mã — ABC-300', 'ABC-310', 'Review Soát — ABC-9'),
        sub('ABC-301', 'Implement feature — ABC-301', 'ABC-320', 'Review Implement — ABC-10'),
        sub('ABC-302', 'Soát fix bug — ABC-302', 'ABC-330', 'Review Soát fix — ABC-11'),
      ],
      isLast: true,
    })],
    [/\/myself$/, () => ({ accountId: 'me' })],
    [/\/worklog\?startedAfter=/, () => ({ worklogs: [], total: 0 })],
  ]);
  const classify = { reviewRegex: /(soát|CR)/i, excludeRegex: /fix/i };
  const res = await restAdapter({ ...cfg, classify }).getSprint();
  assert.deepEqual(res.issues.map((i) => i.key), ['ABC-300', 'ABC-310'], 'only the matching review sub-task and its Review parent');
  const jql = decodeURIComponent(calls.find((c) => c.url.includes('/search/jql') && !c.url.includes('parent%20%3D'))!.url);
  assert.equal(jql.includes('summary ~'), false, jql);
  assert.ok(jql.includes('issuetype in subTaskIssueTypes()'));
  const worklogKeys = calls.filter((c) => c.url.includes('/worklog?')).map((c) => c.url);
  assert.ok(worklogKeys.every((u) => /ABC-300|ABC-310/.test(u)), 'worklogs read only for kept issues');
});

test('toRaw: loggedTotal = aggregatetimespent (incl. subtasks), else timespent (WM-20)', () => {
  assert.equal(toRaw({ key: 'A-1', fields: { timespent: 0, aggregatetimespent: 7200 } }, '').loggedTotal, 7200);
  assert.equal(toRaw({ key: 'A-1', fields: { timespent: 3600 } }, '').loggedTotal, 3600);
  assert.equal(toRaw({ key: 'A-1', fields: {} }, '').loggedTotal, null);
});

test('toRaw: issuelinks -> { type, key } from either direction; malformed entries skipped', () => {
  const issuelinks = [
    { type: { name: 'Relates' }, inwardIssue: { key: 'ABC-095' } },
    { type: { name: 'Relates' }, outwardIssue: { key: 'ABC-096' } },
    { type: { name: 'Blocks' } },
    { type: {}, outwardIssue: { key: 'ABC-1' } },
    { inwardIssue: { key: 'ABC-2' } },
    null,
  ] as unknown as { type?: { name?: string }; inwardIssue?: { key?: string }; outwardIssue?: { key?: string } }[];
  assert.deepEqual(toRaw({ key: 'ABC-1', fields: { issuelinks } }, '').links, [
    { type: 'Relates', key: 'ABC-095' },
    { type: 'Relates', key: 'ABC-096' },
  ]);
  const bad = { key: 'ABC-2', fields: { issuelinks: 'nope' } } as unknown as Parameters<typeof toRaw>[0];
  assert.deepEqual(toRaw(bad, '').links, [], 'wrong type -> []');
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

test('rest logWork: the marker is appended to the ADF comment; an empty comment becomes just the marker', async () => {
  const calls: Call[] = [];
  fakeFetch(async (url, opts) => {
    calls.push({ url, opts });
    if (opts.method === 'POST') return { ok: true, status: 201, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ worklogs: [], total: 0 }) };
  });
  const started = '2026-11-25T09:00:00.000+0700';
  const marker = 'wm:ab12cd34';
  const jira = restAdapter(cfg);

  await jira.logWork('ABC-1', { minutes: 90, started, comment: 'did it', remainingMinutes: 0, marker });
  assert.equal(calls.length, 2, 'the marker check GET runs before the POST');
  assert.match(calls[0]!.url, /\/rest\/api\/3\/issue\/ABC-1\/worklog\?startedAfter=\d+&startAt=0&maxResults=100$/);
  assert.equal(calls[0]!.opts.method, undefined, 'the check is a GET');
  assert.equal(JSON.parse(calls[1]!.opts.body!).comment.content[0].content[0].text, 'did it [wm:ab12cd34]', 'the ADF body carries the marker');

  await jira.logWork('ABC-1', { minutes: 30, started, comment: '', remainingMinutes: null, marker });
  assert.equal(JSON.parse(calls[3]!.opts.body!).comment.content[0].content[0].text, '[wm:ab12cd34]', 'an empty comment is just the marker');
});

test('rest logWork: a marker on a later worklog page skips the POST', async () => {
  const marker = 'wm:deadbeef';
  const calls: Call[] = [];
  fakeFetch(async (url, opts) => {
    calls.push({ url, opts });
    const page = /startAt=0&/.test(url)
      ? { total: 2, worklogs: [{ comment: 'other' }] }
      : { total: 2, worklogs: [{ comment: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: `did it [${marker}]` }] }] } }] };
    return { ok: true, status: 200, json: async () => page };
  });
  await restAdapter(cfg).logWork('ABC-1', { minutes: 30, started: '2026-11-25T09:00:00.000+0700', comment: 'did it', marker });
  assert.deepEqual(calls.map((c) => c.opts.method), [undefined, undefined], 'two GETs and no POST');
  assert.match(calls[0]!.url, /startAt=0&maxResults=100/);
  assert.match(calls[1]!.url, /startAt=1&maxResults=100/);
});

test('rest logWork: a POST that succeeded but lost its reply is not logged twice on retry', async () => {
  const marker = 'wm:0badc0de';
  const stored: { comment?: unknown }[] = [];
  let posts = 0;
  fakeFetch(async (url, opts) => {
    if (opts.method === 'POST') {
      posts++;
      stored.push({ comment: JSON.parse(opts.body!).comment });
      throw new TypeError('network down');
    }
    return { ok: true, status: 200, json: async () => ({ worklogs: stored, total: stored.length }) };
  });
  const jira = restAdapter(cfg);
  const input = { minutes: 30, started: '2026-11-25T09:00:00.000+0700', comment: 'did it', marker };
  await assert.rejects(jira.logWork('ABC-1', input), /network down/);
  await jira.logWork('ABC-1', input);
  assert.equal(posts, 1, 'Jira accepted the first POST; the retry finds its marker and stops');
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
  assert.throws(() => adapterFromEnv({ TRACKER: 'rest', JIRA_BASE_URL: 'x' }), /JIRA_EMAIL/);
});

test('script adapter: a bad JIRA_SCRIPT_TIMEOUT_SECONDS falls back to 60 s, not an instant timeout', async () => {
  // A 0.3 s script must succeed: with NaN ms the timer would fire at once and reject.
  // Node instead of `sleep`: the script runs through the OS shell, and Windows cmd.exe has no sleep binary.
  const sprint = `"${process.execPath}" -e "setTimeout(()=>process.stdout.write(JSON.stringify({issues:[]})),300)"`;
  for (const bad of ['abc', '0', '-5']) {
    const adapter = adapterFromEnv({ TRACKER: 'script', JIRA_SCRIPT_SPRINT: sprint, JIRA_SCRIPT_TIMEOUT_SECONDS: bad });
    const data = await adapter.getSprint();
    assert.deepEqual(data.issues, [], `timeout ${bad}`);
  }
});

test('rest transition: picks the named target, never the first transition of the category', async () => {
  const transitions = [
    { id: '11', to: { name: 'Cancelled', statusCategory: { key: 'done' } } },
    { id: '12', to: { name: 'Closed', statusCategory: { key: 'done' } } },
    { id: '31', to: { name: 'Done', statusCategory: { key: 'done' } } },
    { id: '21', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
    { id: '22', to: { name: 'Blocked', statusCategory: { key: 'indeterminate' } } },
    { id: '23', to: { name: 'In Review', statusCategory: { key: 'indeterminate' } } },
  ];
  const calls = stubFetch([[/\/rest\/api\/3\/issue\/ABC-1\/transitions$/, () => ({ transitions })]]);
  await restAdapter(cfg).transition('ABC-1', 'done');
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.url, 'https://acme.atlassian.net/rest/api/3/issue/ABC-1/transitions');
  assert.equal(calls[1]!.opts.method, 'POST');
  assert.deepEqual(JSON.parse(calls[1]!.opts.body!), { transition: { id: '31' } }, 'Done, not the first done-category status');
  const calls2 = stubFetch([[/transitions$/, () => ({ transitions })]]);
  await restAdapter(cfg).transition('ABC-1', 'indeterminate');
  assert.deepEqual(JSON.parse(calls2[1]!.opts.body!), { transition: { id: '21' } }, 'In Progress, not Blocked');
});

test('rest transition: list order decides; names match case-insensitively', async () => {
  const transitions = [
    { id: '12', to: { name: 'Closed' } },
    { id: '31', to: { name: 'dOnE' } },
  ];
  const calls = stubFetch([[/transitions$/, () => ({ transitions })]]);
  await restAdapter({ ...cfg, doneStatuses: ['Closed', 'Done'] }).transition('ABC-1', 'done');
  assert.deepEqual(JSON.parse(calls[1]!.opts.body!), { transition: { id: '12' } }, 'Closed is first in the list');
  const calls2 = stubFetch([[/transitions$/, () => ({ transitions })]]);
  await restAdapter(cfg).transition('ABC-1', 'done');
  assert.deepEqual(JSON.parse(calls2[1]!.opts.body!), { transition: { id: '31' } }, 'case-insensitive match');
  const calls3 = stubFetch([[/transitions$/, () => ({ transitions })]]);
  await restAdapter({ ...cfg, doneStatuses: ['Completed', 'Done'] }).transition('ABC-1', 'done');
  assert.deepEqual(JSON.parse(calls3[1]!.opts.body!), { transition: { id: '31' } }, 'first listed name that has a match');
});

test('rest transition: no target with the wanted name -> Error naming wanted and available, nothing POSTed', async () => {
  const calls = stubFetch([[/transitions$/, () => ({
    transitions: [
      { id: '11', to: { name: 'Cancelled', statusCategory: { key: 'done' } } },
      { id: '12', to: { name: 'Closed', statusCategory: { key: 'done' } } },
    ],
  })]]);
  await assert.rejects(restAdapter(cfg).transition('ABC-1', 'done'), /Không có transition sang Done cho ABC-1 \(có: Cancelled, Closed\)/);
  assert.equal(calls.length, 1, 'only the GET');
  const blocked = stubFetch([[/transitions$/, () => ({ transitions: [{ id: '21', to: { name: 'Blocked' } }] })]]);
  await assert.rejects(restAdapter(cfg).transition('ABC-1', 'indeterminate'), /Không có transition sang In Progress cho ABC-1 \(có: Blocked\)/);
  assert.equal(blocked.length, 1, 'a same-category status is not accepted');
  const enc = stubFetch([[/transitions$/, () => ({ transitions: [{ id: '5', to: { name: 'Done' } }] })]]);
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

test('mock getIssueContext: ABC-101 has a description link and 2 comments (the Jira part only)', async () => {
  const ctx = await mockAdapter().getIssueContext!('ABC-101');
  assert.match(ctx.description!, /https:\/\/example\.atlassian\.net\/wiki\/spaces\/ABC\/pages\/101/);
  assert.equal(ctx.comments.length, 2);
  assert.equal('pages' in ctx, false);
  assert.deepEqual(await mockAdapter().getIssueContext!('ABC-999'), { description: '', comments: [] });
});

test('rest getIssueContext: description and comments only; the adapter never fetches Confluence', async () => {
  const page = 'https://acme.atlassian.net/wiki/spaces/A/pages/123/Title';
  const calls = stubFetch([
    [/\/rest\/api\/2\/issue\/ABC-1\?fields=description,comment/, () => ({
      fields: { description: `BA: ${page}`, comment: { comments: [{ author: { displayName: 'Ann' }, created: '2026-11-30T09:00:00+07:00', body: `see ${page}` }] } },
    })],
  ]);
  const ctx = await restAdapter(cfg).getIssueContext!('ABC-1');
  assert.equal(ctx.description, `BA: ${page}`);
  assert.deepEqual(ctx.comments, [{ author: 'Ann', created: '2026-11-30T09:00:00+07:00', body: `see ${page}` }]);
  assert.equal('pages' in ctx, false);
  assert.deepEqual(calls.map((c) => c.url), ['https://acme.atlassian.net/rest/api/2/issue/ABC-1?fields=description,comment']);
  assert.equal(calls[0]!.opts.headers.Authorization!, 'Basic ' + Buffer.from('me@acme.com:t0k').toString('base64'));
});

const mcpEnv = (server: string) => ({
  TRACKER: 'agent',
  TRACKER_AGENT_HARNESS: 'claude',
  TRACKER_AGENT_TOOLS: `mcp:${server}`,
  JIRA_BASE_URL: 'https://acme.atlassian.net',
  JIRA_BOARD_ID: '34',
  TRACKER_AGENT_FILE: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wm-mcp-')), 'sprint.json'),
});

test('adapterFromEnv TRACKER=agent + TRACKER_AGENT_TOOLS=mcp: builds the agent adapter and needs the board id', () => {
  const a = adapterFromEnv(mcpEnv('atlassian')) as AgentAdapter;
  assert.equal(a.name, 'agent');
  assert.equal(typeof a.sync, 'function');
  assert.deepEqual(a.agentAccess(), { via: 'tools', tools: [{ kind: 'mcp', server: 'atlassian', access: 'read' }], site: 'acme.atlassian.net' });
  assert.throws(() => adapterFromEnv({ ...mcpEnv('atlassian'), JIRA_BOARD_ID: '' }), /JIRA_BOARD_ID/);
});

test('agentAccess: rest and mock save the context files; TRACKER_AGENT_TOOLS names the MCP server', () => {
  assert.deepEqual(restAdapter(cfg).agentAccess(), { via: 'context-files' });
  assert.deepEqual(mockAdapter().agentAccess(), { via: 'context-files' });
  const mcp = adapterFromEnv(mcpEnv('company')) as AgentAdapter;
  assert.deepEqual(mcp.agentAccess(), { via: 'tools', tools: [{ kind: 'mcp', server: 'company', access: 'read' }], site: 'acme.atlassian.net' });
});
