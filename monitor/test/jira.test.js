'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { restAdapter, adapterFromEnv } = require('../lib/jira');
const { classify } = require('../lib/board');

const cfg = { base: 'https://acme.atlassian.net/', email: 'me@acme.com', token: 't0k', boardId: '42' };
const issue = (key, summary, subtask, cat) => ({
  key, fields: { summary, issuetype: { subtask }, status: { statusCategory: { key: cat } }, parent: subtask ? { key: 'ABC-1' } : undefined },
});

function stubFetch(routes) {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, opts });
    const hit = routes.find(([re]) => re.test(url));
    if (!hit) return { ok: false, status: 404, statusText: 'Not Found' };
    return { ok: true, json: async () => hit[1](url) };
  };
  return calls;
}

test('rest adapter: active sprint, paginated issues, raw mapping, basic auth', async () => {
  const page = (url) => (/startAt=0/.test(url)
    ? { total: 101, issues: Array.from({ length: 100 }, (_, i) => issue(`ABC-${i + 1}`, `Task ${i + 1}`, false, 'new')) }
    : { total: 101, issues: [issue('ABC-200', 'Review Implement — ABC-9', true, 'indeterminate')] });
  const calls = stubFetch([
    [/\/board\/42\/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'Sprint 48', startDate: '2026-11-30', endDate: '2026-12-06' }] })],
    [/\/sprint\/7\/issue/, page],
  ]);
  const { sprint, issues } = await restAdapter(cfg).getSprint();
  assert.equal(sprint.name, 'Sprint 48');
  assert.equal(issues.length, 101);
  const review = issues.find((i) => i.key === 'ABC-200');
  assert.deepEqual(review, { key: 'ABC-200', summary: 'Review Implement — ABC-9', subtask: true, statusCategory: 'indeterminate', parentKey: 'ABC-1', url: 'https://acme.atlassian.net/browse/ABC-200', description: null, oe: null, remaining: null, logged: null, due: null, start: null });
  assert.equal(classify(review), 'review');
  assert.equal(calls[0].opts.headers.Authorization, 'Basic ' + Buffer.from('me@acme.com:t0k').toString('base64'));
  assert.match(calls[1].url, /jql=assignee%20%3D%20currentUser\(\)/);
});

test('rest adapter: time fields fetched and mapped, custom start field', async () => {
  const timed = (startField) => ({
    total: 1,
    issues: [{ key: 'ABC-1', fields: { summary: 'T', status: { statusCategory: { key: 'indeterminate' } }, timeoriginalestimate: 28800, timeestimate: 0, timespent: 3600, duedate: '2026-12-03', [startField]: '2026-11-30' } }],
  });
  const routes = (startField) => [
    [/sprint\?state=active/, () => ({ values: [{ id: 7, name: 'S' }] })],
    [/\/sprint\/7\/issue/, () => timed(startField)],
  ];
  let calls = stubFetch(routes('customfield_10015'));
  let { issues } = await restAdapter(cfg).getSprint();
  assert.deepEqual([issues[0].oe, issues[0].remaining, issues[0].logged, issues[0].due, issues[0].start], [28800, 0, 3600, '2026-12-03', '2026-11-30'], 'timeestimate 0 stays 0');
  for (const f of ['timeoriginalestimate', 'timeestimate', 'timespent', 'duedate', 'customfield_10015']) assert.match(calls[1].url, new RegExp(`[,=]${f}[,&]`));

  calls = stubFetch(routes('customfield_99'));
  ({ issues } = await restAdapter({ ...cfg, startField: 'customfield_99' }).getSprint());
  assert.equal(issues[0].start, '2026-11-30', 'custom start field is read, not only fetched');
  assert.match(calls[1].url, /customfield_99/);

  calls = stubFetch(routes('customfield_77'));
  const env = { JIRA_ADAPTER: 'rest', JIRA_BASE_URL: cfg.base, JIRA_EMAIL: cfg.email, JIRA_TOKEN: cfg.token, JIRA_BOARD_ID: cfg.boardId, JIRA_START_FIELD: 'customfield_77' };
  ({ issues } = await adapterFromEnv(env).getSprint());
  assert.match(calls[1].url, /customfield_77/);
  assert.equal(issues[0].start, '2026-11-30');
});

test('rest adapter: no active sprint and HTTP errors', async () => {
  stubFetch([[/sprint\?state=active/, () => ({ values: [] })]]);
  assert.deepEqual(await restAdapter(cfg).getSprint(), { sprint: null, issues: [] });
  stubFetch([]);
  await assert.rejects(restAdapter(cfg).getSprint(), /Jira 404/);
});

test('adapter selection and missing config', () => {
  assert.equal(adapterFromEnv({}).name, 'mock');
  assert.throws(() => adapterFromEnv({ JIRA_ADAPTER: 'rest', JIRA_BASE_URL: 'x' }), /JIRA_EMAIL/);
});
