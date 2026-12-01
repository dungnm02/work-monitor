// Jira adapters. Both return { sprint: {name, start, end}, issues: [raw issue] } — see board.classify for the raw shape.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { confluenceUrls } = require('./board');

function mockAdapter(file = path.join(__dirname, '..', 'mock', 'sprint.json'), contextFile = path.join(__dirname, '..', 'mock', 'context.json')) {
  const logs = new Map(); // key -> [{ sec, remainingSec }]; in memory only, sprint.json is never written
  const moves = new Map(); // key -> statusCategory set by transition(); in memory only, applied on the next getSprint
  return {
    name: 'mock',
    async getSprint() {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const it of data.issues || []) {
        for (const { sec, remainingSec } of logs.get(it.key) || []) {
          it.logged = (it.logged ?? 0) + sec;
          // adjustEstimate=new sets it; auto subtracts, floors at 0, keeps null
          it.remaining = remainingSec != null ? remainingSec : it.remaining == null ? null : Math.max(0, it.remaining - sec);
        }
        if (moves.has(it.key)) it.statusCategory = moves.get(it.key);
      }
      return data;
    },
    async logWork(key, { minutes, remainingMinutes }) {
      if (!logs.has(key)) logs.set(key, []);
      logs.get(key).push({ sec: minutes * 60, remainingSec: remainingMinutes == null ? null : remainingMinutes * 60 });
    },
    async transition(key, to) {
      moves.set(key, to);
    },
    // Fixed sample per key (mock/context.json); any other key has no context.
    async getContext(key) {
      const all = JSON.parse(fs.readFileSync(contextFile, 'utf8'));
      return all[key] || { description: '', comments: [], pages: [] };
    },
  };
}

// Confluence storage HTML -> plain text: block tags become newlines, other tags are dropped, entities decoded.
function htmlToText(html) {
  return String(html)
    .replace(/<br\s*\/?>|<\/(p|li|h[1-6])>|<h[1-6][^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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
  const post = async (url, body) => {
    const res = await fetch(root + url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) {
      let j = {};
      try { j = (await res.json()) || {}; } catch { /* no JSON body */ }
      const msg = (j.errorMessages && j.errorMessages[0]) ?? Object.values(j.errors || {})[0] ?? url;
      throw new Error(`Jira ${res.status} ${res.statusText} — ${msg}`);
    }
  };

  // One Confluence page as { title, url, content } or, when it cannot be read, { title: url, url, content: null, error }.
  const confluencePage = async (url) => {
    try {
      // The Basic auth header is for the Jira site only: a link to another host (pasted into the ticket) is never fetched.
      if (new URL(url).origin !== new URL(root).origin) return { title: url, url, content: null, error: 'Trang ngoài site Jira — không đọc' };
      const id = (/\/pages\/(\d+)/.exec(url) || /[?&]pageId=(\d+)/.exec(url) || [])[1];
      if (!id) return { title: url, url, content: null, error: 'Không tìm thấy mã trang trong URL' };
      const res = await fetch(`${new URL(url).origin}/wiki/rest/api/content/${id}?expand=body.storage`, { headers });
      if (!res.ok) throw new Error(`Confluence ${res.status} ${res.statusText}`);
      const j = await res.json();
      return { title: j.title || url, url, content: htmlToText((j.body && j.body.storage && j.body.storage.value) || '') };
    } catch (e) {
      return { title: url, url, content: null, error: e.message };
    }
  };

  return {
    name: 'rest',
    // adjustEstimate=new and auto both verified on the home site (2026-11-29).
    async logWork(key, { minutes, started, comment, remainingMinutes }) {
      const adjust = remainingMinutes != null ? `adjustEstimate=new&newEstimate=${remainingMinutes}m` : 'adjustEstimate=auto';
      const body = { timeSpent: `${minutes}m`, started };
      if (comment) body.comment = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: comment }] }] };
      await post(`/rest/api/3/issue/${encodeURIComponent(key)}/worklog?${adjust}`, body);
    },
    // to: 'indeterminate' (In Progress) | 'done'. Picks the first transition whose target status is in that category.
    // Jira REST v3 GET/POST /issue/{key}/transitions as documented; UNVERIFIED against the company Jira.
    async transition(key, to) {
      const k = encodeURIComponent(key);
      const { transitions } = await get(`/rest/api/3/issue/${k}/transitions`);
      const t = (transitions || []).find((x) => x.to && x.to.statusCategory && x.to.statusCategory.key === to);
      if (!t) throw new Error(`Không có transition sang ${to === 'done' ? 'Done' : 'In Progress'} cho ${key}`);
      await post(`/rest/api/3/issue/${k}/transitions`, { transition: { id: t.id } });
    },
    // Description, comments and the Confluence pages linked from either. UNVERIFIED against the company Confluence:
    // GET <origin>/wiki/rest/api/content/<id>?expand=body.storage as documented for Confluence Cloud.
    async getContext(key) {
      const issue = await get(`/rest/api/2/issue/${encodeURIComponent(key)}?fields=description,comment`);
      const f = issue.fields || {};
      const description = typeof f.description === 'string' ? f.description : null;
      const comments = ((f.comment && f.comment.comments) || []).map((c) => ({
        author: (c.author && c.author.displayName) || '',
        created: c.created || '',
        body: typeof c.body === 'string' ? c.body : '',
      }));
      const urls = [...new Set([...confluenceUrls(description), ...comments.flatMap((c) => confluenceUrls(c.body))])];
      const pages = [];
      for (const url of urls) pages.push(await confluencePage(url));
      return { description, comments, pages };
    },
    async getSprint() {
      const sprints = await get(`/rest/agile/1.0/board/${boardId}/sprint?state=active`);
      const s = sprints.values && sprints.values[0];
      if (!s) return { sprint: null, issues: [] };
      const issues = [];
      const jql = encodeURIComponent('assignee = currentUser()');
      for (let startAt = 0; ; startAt += 100) {
        const page = await get(`/rest/agile/1.0/sprint/${s.id}/issue?jql=${jql}&fields=summary,status,issuetype,parent,description,timeoriginalestimate,timeestimate,timespent,aggregatetimespent,duedate,${startField}&maxResults=100&startAt=${startAt}`);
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
    loggedTotal: f.aggregatetimespent ?? f.timespent ?? null, // includes subtasks; verified on the agile endpoint
    due: f.duedate || null,
    start: f[startField] || null,
  };
}

// Seconds from the env -> ms. A value that is not a positive number (NaN, 0, negative) means the 60 s default.
function scriptTimeoutMs(value) {
  const sec = Number(value);
  return (Number.isFinite(sec) && sec > 0 ? sec : 60) * 1000;
}

// JIRA_ADAPTER=mcp: the sync run reaches Jira through the Atlassian MCP; the site and board come from env, no token.
function mcpConfig(env) {
  for (const k of ['JIRA_BASE_URL', 'JIRA_BOARD_ID']) {
    if (!env[k]) throw new Error(`Thiếu biến môi trường ${k}`);
  }
  return { site: new URL(env.JIRA_BASE_URL).host, boardId: env.JIRA_BOARD_ID, startField: env.JIRA_START_FIELD || 'customfield_10015' };
}

function adapterFromEnv(env = process.env, opts = {}) {
  if (env.JIRA_ADAPTER === 'agent' || env.JIRA_ADAPTER === 'mcp') {
    // mcp: the same agent adapter (name stays 'agent'), with the headless run reaching Jira through the Atlassian MCP.
    const mcp = env.JIRA_ADAPTER === 'mcp' ? mcpConfig(env) : null;
    // Lazy require: agent-jira -> runner; keeps this file free of that chain.
    return require('./agent-jira').agentAdapter({
      file: env.JIRA_SPRINT_FILE || path.join(os.homedir(), '.work-monitor', 'sprint.json'),
      harness: env.JIRA_SYNC_HARNESS || env.RUNNER_HARNESS || 'claude',
      skill: mcp ? null : env.JIRA_SYNC_SKILL || null,
      skillDir: mcp ? null : env.JIRA_SYNC_SKILL_DIR || null,
      tools: (env.JIRA_SYNC_TOOLS || '').split(/\s+/).filter(Boolean),
      onDone: opts.onDone,
      mcp,
    });
  }
  if (env.JIRA_ADAPTER === 'script') {
    // Lazy require: keeps the script adapter's dependencies out of this file's load path.
    return require('./jira-script').scriptAdapter({
      sprint: env.JIRA_SCRIPT_SPRINT,
      worklog: env.JIRA_SCRIPT_WORKLOG,
      transition: env.JIRA_SCRIPT_TRANSITION,
      context: env.JIRA_SCRIPT_CONTEXT,
      timeoutMs: scriptTimeoutMs(env.JIRA_SCRIPT_TIMEOUT_SECONDS),
    });
  }
  if ((env.JIRA_ADAPTER || 'mock') === 'rest') {
    return restAdapter({ base: env.JIRA_BASE_URL, email: env.JIRA_EMAIL, token: env.JIRA_TOKEN, boardId: env.JIRA_BOARD_ID, startField: env.JIRA_START_FIELD || undefined });
  }
  return mockAdapter(env.JIRA_MOCK_FILE || undefined);
}

module.exports = { mockAdapter, restAdapter, adapterFromEnv, toRaw };
