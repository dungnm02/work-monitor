// Jira adapters. Both return { sprint: {name, start, end}, issues: [raw issue] } — see board.classify for the raw shape.
'use strict';
const fs = require('fs');
const path = require('path');

function mockAdapter(file = path.join(__dirname, '..', 'mock', 'sprint.json')) {
  return {
    name: 'mock',
    async getSprint() {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    },
  };
}

// Jira Cloud REST, auth = account email + personal API token.
// UNVERIFIED against the company Jira: endpoints follow the public Jira Cloud Agile API docs.
function restAdapter({ base, email, token, boardId, startField = 'customfield_10015' }) {
  for (const [k, v] of Object.entries({ JIRA_BASE_URL: base, JIRA_EMAIL: email, JIRA_TOKEN: token, JIRA_BOARD_ID: boardId })) {
    if (!v) throw new Error(`Thiếu biến môi trường ${k}`);
  }
  const root = base.replace(/\/$/, '');
  const headers = { Authorization: 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64'), Accept: 'application/json' };
  const get = async (url) => {
    const res = await fetch(root + url, { headers });
    if (!res.ok) throw new Error(`Jira ${res.status} ${res.statusText} — ${url}`);
    return res.json();
  };

  return {
    name: 'rest',
    async getSprint() {
      const sprints = await get(`/rest/agile/1.0/board/${boardId}/sprint?state=active`);
      const s = sprints.values && sprints.values[0];
      if (!s) return { sprint: null, issues: [] };
      const issues = [];
      const jql = encodeURIComponent('assignee = currentUser()');
      for (let startAt = 0; ; startAt += 100) {
        const page = await get(`/rest/agile/1.0/sprint/${s.id}/issue?jql=${jql}&fields=summary,status,issuetype,parent,description,timeoriginalestimate,timeestimate,timespent,duedate,${startField}&maxResults=100&startAt=${startAt}`);
        for (const it of page.issues || []) issues.push(toRaw(it, root, startField));
        if (startAt + 100 >= (page.total || 0)) break;
      }
      return { sprint: { name: s.name, start: s.startDate || null, end: s.endDate || null }, issues };
    },
  };
}

// Time fields stay as Jira returns them: seconds, and 'YYYY-MM-DD' dates.
function toRaw(it, root, startField = 'customfield_10015') {
  const f = it.fields || {};
  return {
    key: it.key,
    summary: f.summary || '',
    subtask: !!(f.issuetype && f.issuetype.subtask),
    statusCategory: (f.status && f.status.statusCategory && f.status.statusCategory.key) || 'new',
    parentKey: (f.parent && f.parent.key) || null,
    url: `${root}/browse/${it.key}`,
    description: f.description || null, // string (wiki) or ADF object — board.baLinks handles both
    oe: f.timeoriginalestimate ?? null,
    remaining: f.timeestimate ?? null,
    logged: f.timespent ?? null,
    due: f.duedate || null,
    start: f[startField] || null,
  };
}

function adapterFromEnv(env = process.env) {
  if ((env.JIRA_ADAPTER || 'mock') === 'rest') {
    return restAdapter({ base: env.JIRA_BASE_URL, email: env.JIRA_EMAIL, token: env.JIRA_TOKEN, boardId: env.JIRA_BOARD_ID, startField: env.JIRA_START_FIELD || undefined });
  }
  return mockAdapter(env.JIRA_MOCK_FILE || undefined);
}

module.exports = { mockAdapter, restAdapter, adapterFromEnv, toRaw };
