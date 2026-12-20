// Jira REST adapter (Jira Cloud REST + Agile API). Both shapes: see jira/index.ts and board.classify for the raw issue.
import type { ClassifyOpts, IssueLink, MyWorklog, RawIssue, Sprint, StatusCategory } from '../board/board.ts';
import { classify, implementKeyOf } from '../board/board.ts';
import { DATE_RE, localDate, mondayOnOrBefore } from '../board/time.ts';
import { DEFAULT_DONE_STATUSES, DEFAULT_PROGRESS_STATUSES } from '../config.ts';
import type { ContextComment } from '../context/task-context.ts';
import type { IssueContext } from '../ports/issue-tracker.ts';
import { markedComment, reviewJql, reviewSummaryTerm, type JiraAdapter, type TransitionTarget, type WorklogInput } from './index.ts';

export interface RestConfig {
  base?: string;
  email?: string;
  token?: string;
  boardId?: string;
  startField?: string;
  // Target status names for a transition, first = preferred.
  doneStatuses?: string[];
  progressStatuses?: string[];
  // Review / parent / exclude rules and phases; defaults match the board's when absent.
  classify?: ClassifyOpts;
}

// The Jira JSON this adapter reads (only the fields it asks for).
interface JiraIssueJson {
  key: string;
  fields?: {
    summary?: string;
    issuetype?: { subtask?: boolean };
    status?: { statusCategory?: { key?: string } };
    parent?: JiraParentJson;
    description?: unknown;
    timeoriginalestimate?: number | null;
    timeestimate?: number | null;
    timespent?: number | null;
    aggregatetimespent?: number | null;
    duedate?: string | null;
    issuelinks?: JiraLinkJson[];
    comment?: { comments?: { author?: { displayName?: string }; created?: string; body?: unknown }[] };
    [customField: string]: unknown;
  };
}

// fields.parent: its key, and its summary and status category when the search result carries them.
interface JiraParentJson {
  key?: string;
  fields?: { summary?: string; status?: { statusCategory?: { key?: string } } };
}

// One page of GET /search/jql (enhanced search): nextPageToken until isLast.
interface JiraSearchPage {
  issues?: JiraIssueJson[];
  nextPageToken?: string;
  isLast?: boolean;
}

// One entry of fields.issuelinks; only a type name and one issue key are read.
interface JiraLinkJson {
  type?: { name?: string };
  inwardIssue?: { key?: string };
  outwardIssue?: { key?: string };
}

// GET /issue/{key}/transitions: the fields this adapter reads. The target name chooses the transition.
interface JiraTransitionJson {
  id: string;
  to?: { name?: string };
}

// GET /issue/{key}/worklog: one page of worklogs. The dedupe read looks at the comment; the sprint read keeps the
// current user's minutes since Monday.
interface JiraWorklogPage {
  worklogs?: { author?: { accountId?: string }; started?: string; timeSpentSeconds?: number; comment?: unknown }[];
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

// Container tasks are titled "Review…" (docs/13 §4): the review parent of a review sub-task is fetched for its status.
const REVIEW_TITLE_RE = /^review/i;

// The fields the sprint read and the review read both ask for.
const issueFields = (startField: string): string =>
  `summary,status,issuetype,parent,description,issuelinks,timeoriginalestimate,timeestimate,timespent,aggregatetimespent,duedate,${startField}`;

// The "Review…" parent of a review sub-task as a minimal raw issue (a container: the board does not show it as a card).
// Null when the search result lacks the parent's key, title or status category, or the title is not "Review…".
function reviewParentOf(parent: JiraParentJson | undefined, root: string, parentReviewRegex = REVIEW_TITLE_RE): RawIssue | null {
  const f = parent?.fields;
  const category = f?.status?.statusCategory?.key;
  if (!parent?.key || !f?.summary || !category || !parentReviewRegex.test(f.summary)) return null;
  return {
    key: parent.key,
    summary: f.summary,
    subtask: false,
    statusCategory: category as StatusCategory,
    parentKey: null,
    url: `${root}/browse/${parent.key}`,
  };
}

// 00:00 local of the started day, in ms: the lower bound of the dedupe read.
function dayStartMs(started: string | undefined): number {
  const day = started && /^\d{4}-\d{2}-\d{2}/.test(started) ? started.slice(0, 10) : null;
  const d = day ? new Date(`${day}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) d.setTime(Date.now());
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// At most `limit` promises in flight: the sprint read asks Jira for one worklog query per issue.
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      const item = items[i];
      if (item !== undefined) out[i] = await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// Jira Cloud REST, auth = account email + personal API token.
// UNVERIFIED against the company Jira: endpoints follow the public Jira Cloud Agile API docs.
export function restAdapter({ base, email, token, boardId, startField = 'customfield_10015', doneStatuses = DEFAULT_DONE_STATUSES, progressStatuses = DEFAULT_PROGRESS_STATUSES, classify: classifyOpts }: RestConfig): JiraAdapter {
  for (const [k, v] of Object.entries({ JIRA_BASE_URL: base, JIRA_EMAIL: email, JIRA_TOKEN: token, JIRA_BOARD_ID: boardId })) {
    if (!v) throw new Error(`Thiếu biến môi trường ${k}`);
  }
  const root = String(base).replace(/\/$/, '');
  const parentReviewRegex = classifyOpts?.parentReviewRegex || REVIEW_TITLE_RE;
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
  // Jira is the source of truth for what is already logged: the current user's worklogs since Monday, for the draft.
  // GET /issue/{key}/worklog?startedAfter (ms) and GET /myself are documented; UNVERIFIED against the company Jira.
  const myWorklogsOf = async (key: string, accountId: string, since: number): Promise<MyWorklog[]> => {
    const out: MyWorklog[] = [];
    for (let startAt = 0; ;) {
      const page = await get<JiraWorklogPage>(`/rest/api/3/issue/${encodeURIComponent(key)}/worklog?startedAfter=${since}&startAt=${startAt}&maxResults=100`);
      const list = page.worklogs || [];
      for (const w of list) {
        if (!w.author || w.author.accountId !== accountId) continue;
        if (typeof w.started !== 'string' || typeof w.timeSpentSeconds !== 'number') continue;
        if (Date.parse(w.started) < since) continue; // the API filters too; keep the Monday bound when it does not
        const text = commentText(w.comment).trim();
        out.push({ started: w.started, minutes: Math.round(w.timeSpentSeconds / 60), ...(text && { comment: text }) });
      }
      startAt += list.length;
      if (!list.length || startAt >= (page.total ?? 0)) break;
    }
    return out;
  };

  // Review sub-tasks assigned to me outside the sprint (open, or Done since the sprint start), each with its "Review…"
  // parent (docs/13 §4). Enhanced search GET /rest/api/3/search/jql: UNVERIFIED against the company Jira.
  const addOutsideReviews = async (issues: RawIssue[], sprintStart: string | null): Promise<void> => {
    const listed = new Set(issues.map((i) => i.key));
    const add = (issue: RawIssue): void => {
      if (listed.has(issue.key)) return;
      listed.add(issue.key);
      issues.push(issue);
    };
    const reviewRegex = classifyOpts?.reviewRegex ?? /\breview\b/i;
    // Only a broad JQL (no summary clause) needs a local filter; with a summary term keep the old behavior.
    const broad = reviewSummaryTerm(reviewRegex) === null;
    const jql = encodeURIComponent(reviewJql(sprintStart, reviewRegex));
    let token: string | undefined;
    do {
      const tokenParam = token ? `&nextPageToken=${encodeURIComponent(token)}` : '';
      const page = await get<JiraSearchPage>(`/rest/api/3/search/jql?jql=${jql}&fields=${issueFields(startField)}&maxResults=100${tokenParam}`);
      for (const it of page.issues || []) {
        const raw = toRaw(it, root, startField);
        if (broad && classify(raw, classifyOpts) !== 'review') continue;
        add(raw);
        const parent = reviewParentOf(it.fields?.parent, root, parentReviewRegex);
        if (parent) add(parent);
      }
      token = page.isLast ? undefined : page.nextPageToken;
    } while (token);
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
      const issues: RawIssue[] = [];
      if (s) {
        const jql = encodeURIComponent('assignee = currentUser()');
        for (let startAt = 0; ; startAt += 100) {
          const page = await get<{ issues?: JiraIssueJson[]; total?: number }>(`/rest/agile/1.0/sprint/${s.id}/issue?jql=${jql}&fields=${issueFields(startField)}&maxResults=100&startAt=${startAt}`);
          for (const it of page.issues || []) issues.push(toRaw(it, root, startField));
          if (startAt + 100 >= (page.total || 0)) break;
        }
      }
      // Review sub-tasks outside the sprint are read with or without an active sprint (open ones only without).
      const startDay = s?.startDate?.slice(0, 10);
      await addOutsideReviews(issues, startDay && DATE_RE.test(startDay) ? startDay : null);
      // Every review sub-task needs its Review parent (with links) in issues; a minimal parent gets its links fetched.
      const byKey = new Map(issues.map((i) => [i.key, i] as const));
      const seenParents = new Set<string>();
      for (const issue of [...issues]) {
        if (classify(issue, classifyOpts) !== 'review' || !issue.parentKey || seenParents.has(issue.parentKey)) continue;
        const parentKey = issue.parentKey;
        seenParents.add(parentKey);
        const existing = byKey.get(parentKey);
        if (existing) {
          if (existing.links?.some((l) => /relat/i.test(l.type))) continue;
          try {
            const p = await get<JiraIssueJson>(`/rest/api/3/issue/${encodeURIComponent(parentKey)}?fields=issuelinks`);
            existing.links = linksOf(p.fields?.issuelinks);
          } catch { /* best-effort: keep the parent without links */ }
          continue;
        }
        try {
          const p = await get<JiraIssueJson>(`/rest/api/3/issue/${encodeURIComponent(parentKey)}?fields=summary,status,issuetype,parent,issuelinks`);
          const raw = toRaw(p, root, startField);
          if (!raw.subtask && parentReviewRegex.test(raw.summary)) {
            issues.push(raw);
            byKey.set(raw.key, raw);
          }
        } catch { /* best-effort: skip an unreadable parent */ }
      }
      // Linked implement tasks and their sub-tasks for peer review context; never in issues, so no worklogs are read.
      const related: RawIssue[] = [];
      const known = new Set(byKey.keys());
      const addRelated = (raw: RawIssue): void => {
        if (known.has(raw.key)) return;
        known.add(raw.key);
        related.push(raw);
      };
      const implKeys = new Set<string>();
      for (const issue of issues) {
        if (classify(issue, classifyOpts) !== 'review' || !issue.parentKey) continue;
        const key = implementKeyOf(issue, byKey.get(issue.parentKey), classifyOpts);
        if (key) implKeys.add(key);
      }
      for (const key of implKeys) {
        if (!known.has(key)) {
          try {
            addRelated(toRaw(await get<JiraIssueJson>(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=${issueFields(startField)}`), root, startField));
          } catch { continue; }
        }
        try {
          const jql = encodeURIComponent(`parent = ${key}`);
          let token: string | undefined;
          do {
            const tokenParam = token ? `&nextPageToken=${encodeURIComponent(token)}` : '';
            const page = await get<JiraSearchPage>(`/rest/api/3/search/jql?jql=${jql}&fields=${issueFields(startField)}&maxResults=100${tokenParam}`);
            for (const it of page.issues || []) addRelated(toRaw(it, root, startField));
            token = page.isLast ? undefined : page.nextPageToken;
          } while (token);
        } catch { /* best-effort: keep the implement issue without its sub-tasks */ }
      }
      // One /myself for the whole read, then the worklogs of every issue, four requests at a time.
      const me = issues.length ? await get<{ accountId?: string }>('/rest/api/3/myself') : null;
      if (me) {
        const { accountId } = me;
        if (!accountId) throw new Error('Jira /myself không trả accountId — không lọc được worklog của mình');
        const since = new Date(`${mondayOnOrBefore(localDate(new Date()))}T00:00:00`).getTime();
        const logs = await mapLimit(issues, 4, (issue) => myWorklogsOf(issue.key, accountId, since));
        issues.forEach((issue, i) => {
          const list = logs[i] ?? [];
          if (list.length) issue.myWorklogs = list;
        });
      }
      const sprint: Sprint | null = s ? { name: s.name, start: s.startDate || null, end: s.endDate || null } : null;
      return { sprint, issues, ...(related.length ? { related } : {}) };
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
    links: linksOf(f.issuelinks),
    oe: f.timeoriginalestimate ?? null,
    remaining: f.timeestimate ?? null,
    logged: f.timespent ?? null,
    loggedTotal: f.aggregatetimespent ?? f.timespent ?? null, // includes subtasks; verified on the agile endpoint
    due: f.duedate || null,
    start: (f[startField] as string | undefined) || null,
  };
}

// Jira issuelinks -> [{ type: type.name, key: (inwardIssue ?? outwardIssue).key }], skipping malformed entries.
function linksOf(list: unknown): IssueLink[] {
  if (!Array.isArray(list)) return [];
  const out: IssueLink[] = [];
  for (const item of list) {
    const l = item as JiraLinkJson | null;
    const type = l && typeof l === 'object' && l.type && l.type.name;
    const key = l && typeof l === 'object' ? ((l.inwardIssue && l.inwardIssue.key) ?? (l.outwardIssue && l.outwardIssue.key)) : undefined;
    if (typeof type === 'string' && type && typeof key === 'string' && key) out.push({ type, key });
  }
  return out;
}
