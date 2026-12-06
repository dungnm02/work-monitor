// Jira REST adapter (Jira Cloud REST + Agile API). Both shapes: see jira/index.ts and board.classify for the raw issue.
import type { RawIssue, Sprint, StatusCategory } from '../board/board.ts';
import { confluenceUrls } from '../board/board.ts';
import type { ContextComment, ContextPage } from '../context/task-context.ts';
import type { AdapterContext, JiraAdapter, TransitionTarget, WorklogInput } from './index.ts';

export interface RestConfig {
  base?: string;
  email?: string;
  token?: string;
  boardId?: string;
  startField?: string;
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

interface ConfluencePageJson {
  title?: string;
  body?: { storage?: { value?: string } };
}

// Confluence storage HTML -> plain text: block tags become newlines, other tags are dropped, entities decoded.
function htmlToText(html: string): string {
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
export function restAdapter({ base, email, token, boardId, startField = 'customfield_10015' }: RestConfig): JiraAdapter {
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

  // One Confluence page as { title, url, content } or, when it cannot be read, { title: url, url, content: null, error }.
  const confluencePage = async (url: string): Promise<ContextPage & { title: string; url: string }> => {
    try {
      // The Basic auth header is for the Jira site only: a link to another host (pasted into the ticket) is never fetched.
      if (new URL(url).origin !== new URL(root).origin) return { title: url, url, content: null, error: 'Trang ngoài site Jira — không đọc' };
      const id = (/\/pages\/(\d+)/.exec(url) || /[?&]pageId=(\d+)/.exec(url) || [])[1];
      if (!id) return { title: url, url, content: null, error: 'Không tìm thấy mã trang trong URL' };
      const res = await fetch(`${new URL(url).origin}/wiki/rest/api/content/${id}?expand=body.storage`, { headers });
      if (!res.ok) throw new Error(`Confluence ${res.status} ${res.statusText}`);
      const j = (await res.json()) as ConfluencePageJson;
      return { title: j.title || url, url, content: htmlToText((j.body && j.body.storage && j.body.storage.value) || '') };
    } catch (e) {
      return { title: url, url, content: null, error: (e as Error).message };
    }
  };

  return {
    name: 'rest',
    agentAccess: () => ({ via: 'context-files' }),
    // adjustEstimate=new and auto both verified on the home site (2026-11-29).
    async logWork(key: string, { minutes, started, comment, remainingMinutes }: WorklogInput) {
      const adjust = remainingMinutes != null ? `adjustEstimate=new&newEstimate=${remainingMinutes}m` : 'adjustEstimate=auto';
      const body: { timeSpent: string; started?: string; comment?: unknown } = { timeSpent: `${minutes}m`, started };
      if (comment) body.comment = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: comment }] }] };
      await post(`/rest/api/3/issue/${encodeURIComponent(key)}/worklog?${adjust}`, body);
    },
    // to: 'indeterminate' (In Progress) | 'done'. Picks the first transition whose target status is in that category.
    // Jira REST v3 GET/POST /issue/{key}/transitions as documented; UNVERIFIED against the company Jira.
    async transition(key: string, to: TransitionTarget) {
      const k = encodeURIComponent(key);
      const { transitions } = await get<{ transitions?: { id: string; to?: { statusCategory?: { key?: string } } }[] }>(`/rest/api/3/issue/${k}/transitions`);
      const t = (transitions || []).find((x) => x.to && x.to.statusCategory && x.to.statusCategory.key === to);
      if (!t) throw new Error(`Không có transition sang ${to === 'done' ? 'Done' : 'In Progress'} cho ${key}`);
      await post(`/rest/api/3/issue/${k}/transitions`, { transition: { id: t.id } });
    },
    // Description, comments and the Confluence pages linked from either. UNVERIFIED against the company Confluence:
    // GET <origin>/wiki/rest/api/content/<id>?expand=body.storage as documented for Confluence Cloud.
    async getContext(key: string): Promise<AdapterContext> {
      const issue = await get<JiraIssueJson>(`/rest/api/2/issue/${encodeURIComponent(key)}?fields=description,comment`);
      const f = issue.fields || {};
      const description = typeof f.description === 'string' ? f.description : null;
      const comments: ContextComment[] = ((f.comment && f.comment.comments) || []).map((c) => ({
        author: (c.author && c.author.displayName) || '',
        created: c.created || '',
        body: typeof c.body === 'string' ? c.body : '',
      }));
      const urls = [...new Set([...confluenceUrls(description), ...comments.flatMap((c) => confluenceUrls(c.body))])];
      const pages: ContextPage[] = [];
      for (const url of urls) pages.push(await confluencePage(url));
      return { description, comments, pages };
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
