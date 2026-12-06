// Jira REST adapter (Jira Cloud REST + Agile API). Both shapes: see jira/index.ts and board.classify for the raw issue.
import type { RawIssue, Sprint, StatusCategory } from '../board/board.ts';
import { DEFAULT_DONE_STATUSES, DEFAULT_PROGRESS_STATUSES } from '../config.ts';
import type { ContextComment } from '../context/task-context.ts';
import type { IssueContext } from '../ports/issue-tracker.ts';
import { markedComment, type JiraAdapter, type TransitionTarget, type WorklogInput } from './index.ts';

export interface RestConfig {
  base?: string;
  email?: string;
  token?: string;
  boardId?: string;
  startField?: string;
  // Target status names for a transition, first = preferred.
  doneStatuses?: string[];
  progressStatuses?: string[];
}

// The Jira JSON this adapter reads (only the fields it asks for).
interface JiraIssueJson {
  key: string;
  fields?: {
    summary?: string;
    issuetype?: { subtask?: boolean };
    status?: { statusCategory?: { key?: string } };
    parent?: { key?: string };
    description?: unknown;
    timeoriginalestimate?: number | null;
    timeestimate?: number | null;
    timespent?: number | null;
    aggregatetimespent?: number | null;
    duedate?: string | null;
    comment?: { comments?: { author?: { displayName?: string }; created?: string; body?: unknown }[] };
    [customField: string]: unknown;
  };
}

// GET /issue/{key}/transitions: the fields this adapter reads. The target name chooses the transition.
interface JiraTransitionJson {
  id: string;
  to?: { name?: string };
}

// GET /issue/{key}/worklog: one page of the worklogs the dedupe read looks at.
interface JiraWorklogPage {
  worklogs?: { comment?: unknown }[];
  total?: number;
}

// Worklog comment as plain text: Jira returns a string or an ADF body.
function commentText(body: unknown): string {
  if (typeof body === 'string') return body;
  if (!body || typeof body !== 'object') return '';
  const o = body as { text?: unknown; content?: unknown };
  if (typeof o.text === 'string') return o.text;
  return Array.isArray(o.content) ? o.content.map(commentText).join('') : '';
}

// 00:00 local of the started day, in ms: the lower bound of the dedupe read.
function dayStartMs(started: string | undefined): number {
  const day = started && /^\d{4}-\d{2}-\d{2}/.test(started) ? started.slice(0, 10) : null;
  const d = day ? new Date(`${day}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) d.setTime(Date.now());
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// Jira Cloud REST, auth = account email + personal API token.
// UNVERIFIED against the company Jira: endpoints follow the public Jira Cloud Agile API docs.
export function restAdapter({ base, email, token, boardId, startField = 'customfield_10015', doneStatuses = DEFAULT_DONE_STATUSES, progressStatuses = DEFAULT_PROGRESS_STATUSES }: RestConfig): JiraAdapter {
  for (const [k, v] of Object.entries({ JIRA_BASE_URL: base, JIRA_EMAIL: email, JIRA_TOKEN: token, JIRA_BOARD_ID: boardId })) {
    if (!v) throw new Error(`Thiếu biến môi trường ${k}`);
  }
  const root = String(base).replace(/\/$/, '');
  const headers = { Authorization: 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64'), Accept: 'application/json' };
  const get = async <T>(url: string): Promise<T> => {
    const res = await fetch(root + url, { headers });
    if (!res.ok) throw new Error(`Jira ${res.status} ${res.statusText} — ${url}`);
    return (await res.json()) as T;
  };
  const post = async (url: string, body: unknown): Promise<void> => {
    const res = await fetch(root + url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) {
      let j: { errorMessages?: string[]; errors?: Record<string, string> } = {};
      try { j = (await res.json()) || {}; } catch { /* no JSON body */ }
      const msg = (j.errorMessages && j.errorMessages[0]) ?? Object.values(j.errors || {})[0] ?? url;
      throw new Error(`Jira ${res.status} ${res.statusText} — ${msg}`);
    }
  };

  return {
    name: 'rest',
    agentAccess: () => ({ via: 'context-files' }),
    // adjustEstimate=new and auto both verified on the home site (2026-11-29).
    async logWork(key: string, { minutes, started, comment, remainingMinutes, marker }: WorklogInput) {
      const k = encodeURIComponent(key);
      // Jira may already have this worklog (network lost after the POST): the marker in its comment proves it.
      // GET /issue/{key}/worklog?startedAfter is documented; UNVERIFIED against the company Jira.
      if (marker) {
        const since = dayStartMs(started);
        for (let startAt = 0; ;) {
          const page = await get<JiraWorklogPage>(`/rest/api/3/issue/${k}/worklog?startedAfter=${since}&startAt=${startAt}&maxResults=100`);
          const list = page.worklogs || [];
          if (list.some((w) => commentText(w.comment).includes(marker))) return undefined;
          startAt += list.length;
          if (!list.length || startAt >= (page.total ?? 0)) break;
        }
      }
      const adjust = remainingMinutes != null ? `adjustEstimate=new&newEstimate=${remainingMinutes}m` : 'adjustEstimate=auto';
      const text = markedComment(comment, marker);
      const body: { timeSpent: string; started?: string; comment?: unknown } = { timeSpent: `${minutes}m`, started };
      if (text) body.comment = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
      await post(`/rest/api/3/issue/${k}/worklog?${adjust}`, body);
      return undefined;
    },
    // to: 'indeterminate' (In Progress) | 'done'. Picks the transition whose target status name matches the first
    // name of that priority list (case-insensitive); no match refuses instead of taking another status of the category.
    // Jira REST v3 GET/POST /issue/{key}/transitions as documented; UNVERIFIED against the company Jira.
    async transition(key: string, to: TransitionTarget) {
      const k = encodeURIComponent(key);
      const { transitions } = await get<{ transitions?: JiraTransitionJson[] }>(`/rest/api/3/issue/${k}/transitions`);
      const targets = (transitions || []).flatMap((t) => (typeof t.to?.name === 'string' ? [{ id: t.id, name: t.to.name }] : []));
      const wanted = to === 'done' ? doneStatuses : progressStatuses;
      const name = wanted.find((w) => targets.some((t) => t.name.toLowerCase() === w.toLowerCase()));
      const target = name == null ? undefined : targets.find((t) => t.name.toLowerCase() === name.toLowerCase());
      if (!target) {
        const available = [...new Set(targets.map((t) => t.name))].join(', ') || 'không có';
        throw new Error(`Không có transition sang ${wanted.join(', ')} cho ${key} (có: ${available})`);
      }
      await post(`/rest/api/3/issue/${k}/transitions`, { transition: { id: target.id } });
      return undefined;
    },
    // The Jira part only: description and comments. Confluence pages belong to DocSource and the core joins them.
    async getIssueContext(key: string): Promise<IssueContext> {
      const issue = await get<JiraIssueJson>(`/rest/api/2/issue/${encodeURIComponent(key)}?fields=description,comment`);
      const f = issue.fields || {};
      const description = typeof f.description === 'string' ? f.description : null;
      const comments: ContextComment[] = ((f.comment && f.comment.comments) || []).map((c) => ({
        author: (c.author && c.author.displayName) || '',
        created: c.created || '',
        body: typeof c.body === 'string' ? c.body : '',
      }));
      return { description, comments };
    },
    async getSprint() {
      const sprints = await get<{ values?: { id: number; name: string; startDate?: string; endDate?: string }[] }>(`/rest/agile/1.0/board/${boardId}/sprint?state=active`);
      const s = sprints.values && sprints.values[0];
      if (!s) return { sprint: null, issues: [] };
      const issues: RawIssue[] = [];
      const jql = encodeURIComponent('assignee = currentUser()');
      for (let startAt = 0; ; startAt += 100) {
        const page = await get<{ issues?: JiraIssueJson[]; total?: number }>(`/rest/agile/1.0/sprint/${s.id}/issue?jql=${jql}&fields=summary,status,issuetype,parent,description,timeoriginalestimate,timeestimate,timespent,aggregatetimespent,duedate,${startField}&maxResults=100&startAt=${startAt}`);
        for (const it of page.issues || []) issues.push(toRaw(it, root, startField));
        if (startAt + 100 >= (page.total || 0)) break;
      }
      const sprint: Sprint = { name: s.name, start: s.startDate || null, end: s.endDate || null };
      return { sprint, issues };
    },
  };
}

// Time fields stay as Jira returns them: seconds, and 'YYYY-MM-DD' dates.
export function toRaw(it: JiraIssueJson, root: string, startField = 'customfield_10015'): RawIssue {
  const f = it.fields || {};
  return {
    key: it.key,
    summary: f.summary || '',
    subtask: !!(f.issuetype && f.issuetype.subtask),
    statusCategory: ((f.status && f.status.statusCategory && f.status.statusCategory.key) || 'new') as StatusCategory,
    parentKey: (f.parent && f.parent.key) || null,
    url: `${root}/browse/${it.key}`,
    description: f.description || null, // string (wiki) or ADF object — board.baLinks handles both
    oe: f.timeoriginalestimate ?? null,
    remaining: f.timeestimate ?? null,
    logged: f.timespent ?? null,
    loggedTotal: f.aggregatetimespent ?? f.timespent ?? null, // includes subtasks; verified on the agile endpoint
    due: f.duedate || null,
    start: (f[startField] as string | undefined) || null,
  };
}
