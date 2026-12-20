// Agent Jira adapter: the company Jira is reachable only through a browser skill, so an agent writes the sprint file
// (sprint.json) and this adapter reads it. Worklogs go to an outbox that the next sync run submits.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { ClassifyOpts, RawIssue } from '../board/board.ts';
import { DATE_RE, openFailures, type OutboxEventLike } from '../board/time.ts';
import { DEFAULT_DONE_STATUSES, DEFAULT_PROGRESS_STATUSES } from '../config.ts';
import type { AgentCli, AgentRunRequest, ToolGrant } from '../ports/agent-cli.ts';
import { markedComment, reviewJql, type JiraAdapter, type OutboxFailure, type SprintData, type TransitionTarget, type WorklogInput } from './index.ts';

const SYNC_TIMEOUT_MS = 10 * 60 * 1000;
// Where the agent puts the sprint start date (YYYY-MM-DD) in the review JQL: it is known only at run time.
const REVIEW_START = '<sprint start date, YYYY-MM-DD>';

// Sprint file issues are written by an agent: keep only what the board can read, and drop the rest.
// A field that is absent stays absent; a present field of the wrong type becomes null.
const DATE_FIELDS = ['due', 'start'];
const NUM_FIELDS = ['oe', 'remaining', 'logged', 'loggedTotal'];
const isDate = (v: unknown): boolean => typeof v === 'string' && DATE_RE.test(v);
const isNumber = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
// links: keep { type, key } string pairs only; a bad list (or entry) is dropped, never a crash.
const isLink = (v: unknown): v is { type: string; key: string } => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const l = v as Record<string, unknown>;
  return typeof l.type === 'string' && l.type !== '' && typeof l.key === 'string' && l.key !== '';
};
const isTime = (v: unknown): boolean => typeof v === 'string' && Number.isFinite(Date.parse(v));

// The current user's worklogs: keep the readable entries, drop the rest; not an array → null.
function normaliseWorklogs(v: unknown): NonNullable<RawIssue['myWorklogs']> | null {
  if (!Array.isArray(v)) return null;
  const out: NonNullable<RawIssue['myWorklogs']> = [];
  for (const item of v) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const w = item as Record<string, unknown>;
    if (!isTime(w.started) || !isNumber(w.minutes)) continue;
    out.push({ started: w.started as string, minutes: w.minutes as number, ...(typeof w.comment === 'string' && { comment: w.comment }) });
  }
  return out;
}

export function normaliseIssues(list: unknown): RawIssue[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object' && !Array.isArray(i) && typeof i.key === 'string')
    .map((i) => {
      const o: Record<string, unknown> = { ...i };
      for (const f of DATE_FIELDS) if (f in o && !isDate(o[f])) o[f] = null;
      for (const f of NUM_FIELDS) if (f in o && !isNumber(o[f])) o[f] = null;
      if ('links' in o) o.links = Array.isArray(o.links) ? o.links.filter(isLink) : [];
      if ('myWorklogs' in o) o.myWorklogs = normaliseWorklogs(o.myWorklogs);
      return o as unknown as RawIssue;
    });
}

export const SPRINT_SHAPE = `{
  "sprint": { "name": "Sprint 12", "start": "2026-11-30T00:00:00Z", "end": "2026-12-11T23:59:59Z" },
  "issues": [
    { "key": "ABC-101", "summary": "title", "subtask": false, "statusCategory": "new | indeterminate | done",
      "parentKey": null, "url": "https://jira.example/browse/ABC-101",
      "description": "plain text, keep every URL, line breaks and section headings",
      "links": [{ "type": "Relates", "key": "ABC-095" }],
      "oe": 28800, "remaining": 10800, "logged": 21600, "loggedTotal": 21600, "due": "2026-12-03", "start": "2026-11-30",
      "myWorklogs": [{ "started": "2026-12-01T09:00:00.000+0700", "minutes": 30, "comment": "what was done" }] }
  ],
  "related": [
    { "key": "ABC-090", "summary": "Implement ...", "subtask": false, "statusCategory": "indeterminate",
      "parentKey": null, "url": "https://jira.example/browse/ABC-090", "description": "the implement task and its sub-tasks, descriptions kept",
      "links": [] }
  ]
}
Times are seconds (original estimate, remaining estimate, time spent, time spent incl. sub-tasks). Dates are YYYY-MM-DD.
statusCategory: "new" = to do, "indeterminate" = in progress / review, "done" = done. Use null for anything you cannot read.
links: every issue link of the issue, in both directions; "type" is the Jira link type name (e.g. "Relates"), "key" the other issue. Use [] when the issue has none. Every review sub-task's Review parent is an entry in "issues" with its full links array.
myWorklogs: only my worklogs since Monday of this week — "started" as Jira returns it, "minutes" logged, "comment" the
worklog text kept as Jira has it (including any [wm:...] marker); use [] when there are none.
related: top-level only: for each Review parent, take the first relates-to link in its "links" other than the review sub-task or the parent itself; put that implement task and all its sub-tasks (including Analyze, with their descriptions), same issue shape, in "related", and only entries whose key is not already in "issues" (never add missing or other entries to "issues"); never shown as cards; use [] when there are none.`;

// Atlassian MCP tools live in the claude adapter: the core only asks for a neutral mcp grant (docs/11 4.3).

export interface McpConfig {
  server: string;
  site: string;
  boardId: string;
  startField: string;
}

interface SyncPromptInput {
  file: string;
  outbox: string;
  done: string;
  skill?: string | null;
  skillDir?: string | null;
  mcp?: McpConfig | null;
  // Target status names for a transition, first = preferred.
  doneStatuses?: string[];
  progressStatuses?: string[];
  // Review / parent / exclude rules; defaults match the board's when absent.
  classify?: ClassifyOpts;
}

// Board defaults (board.ts) when buildSyncPrompt is called without classify rules.
const DEFAULT_REVIEW_REGEX = /\breview\b/i;
const DEFAULT_PARENT_REVIEW_REGEX = /^review/i;
const DEFAULT_EXCLUDE_REGEX = /fix/i;

// mcp: null = the company skill path (unchanged); { server, site, boardId, startField } = the MCP path.
export function buildSyncPrompt({ file, outbox, done, skill, skillDir, mcp, doneStatuses = DEFAULT_DONE_STATUSES, progressStatuses = DEFAULT_PROGRESS_STATUSES, classify }: SyncPromptInput): string {
  const reviewRegex = classify?.reviewRegex || DEFAULT_REVIEW_REGEX;
  const parentReviewRegex = classify?.parentReviewRegex || DEFAULT_PARENT_REVIEW_REGEX;
  const excludeRegex = classify?.excludeRegex || DEFAULT_EXCLUDE_REGEX;
  const reviewRe = reviewRegex.toString();
  const parentRe = parentReviewRegex.toString();
  const excludeRe = excludeRegex.toString();
  const reach = mcp
    ? [`Reach Jira only through the Jira tools granted to this run (MCP server ${mcp.server}). Use "${mcp.site}" as cloudId in every call. Do not use a browser, curl or any other way to reach Jira.`]
    : [
      `Use the company Jira skill${skill ? ` (named "${skill}")` : ''} — it reads Jira through a browser. Do not use any other way to reach Jira.`,
      ...(skillDir ? [`The skill's instructions are in ${path.join(skillDir, 'SKILL.md')}: read that file first and follow it; its scripts are in ${skillDir}.`] : []),
    ];
  const worklog = mcp
    ? `  - A line without "type" is a worklog. Before logging it, read the worklogs already on that issue for the day of "started" (executeRead with name "getJiraIssue" and fields including "worklog"). If any worklog comment contains the line's "marker" (e.g. "wm:ab12cd34"), Jira already has it: append {"id":"<id>","ok":true} to the done file and do not log it again. Otherwise call executeWrite with name "addOrEditJiraIssueWorklog" and inputs { issueIdOrKey: <"key">, timeSpent: "<minutes>m", started: <"started">, comment: <"comment"> } (omit comment when empty; the comment already ends with the marker, keep it). Jira then reduces the remaining estimate by itself. If "remainingMinutes" is not null, afterwards set the remaining estimate with editJiraIssue, fields { "timetracking": { "remainingEstimate": "<remainingMinutes>m" } }.`
    : `  - A line without "type" is a worklog. Before logging it, use the company Jira skill to read the worklogs already on that issue for the day of "started". If any worklog comment contains the line's "marker" (e.g. "wm:ab12cd34"), Jira already has it: append {"id":"<id>","ok":true} to the done file and do not log it again. Otherwise log work on the Jira issue whose key is the "key" field — time spent = "minutes" minutes, started = "started", work description = "comment" (it already ends with the marker, keep it); if "remainingMinutes" is not null, set the remaining estimate to that many minutes, otherwise let Jira reduce it automatically. If the skill cannot log work, the result is ok:false with error "skill cannot log work".`;
  const names = (list: string[]) => list.map((n) => `"${n}"`).join(', ');
  const transition = mcp
    ? `  - A line with "type":"transition" is a status change: call executeRead with name "listJiraIssueTransitions" for the "key", then pick the transition whose target status name equals one of ${names(progressStatuses)} (in that order) when "to" is "indeterminate", or one of ${names(doneStatuses)} (in that order) when "to" is "done" — compare names case-insensitively. Never pick another status of the same category. Call transitionJiraIssue with the picked transitionId. If no target status matches, the result is ok:false with error "no transition to <names>".`
    : `  - A line with "type":"transition" is a status change: move the Jira issue whose key is the "key" field to a status whose name equals one of ${names(progressStatuses)} (in that order) when "to" is "indeterminate", or one of ${names(doneStatuses)} (in that order) when "to" is "done" — compare names case-insensitively. Use the company Jira skill to find the transition. Never pick another status of the same category. If no target status matches, the result is ok:false with error "no transition to <names>". If the skill cannot transition issue at all, the result is ok:false with error "skill cannot transition issue".`;
  const sprint = mcp
    ? [
      `Step 2 — sprint. Call executeRead with name "listJiraBoardSprints" and inputs { boardId: ${mcp.boardId}, state: "active" } for the sprint name, start and end. With no active sprint, the sprint is null and there is no sprint search. Otherwise call searchJiraIssuesUsingJql with jql "sprint = <sprint id> AND assignee = currentUser()", view "full", fields ["summary","status","issuetype","parent","description","issuelinks","timeoriginalestimate","timeestimate","timespent","aggregatetimespent","duedate","${mcp.startField}"], and page with nextPageToken until isLast. Sub-tasks are included. "start" comes from ${mcp.startField}; "url" is https://${mcp.site}/browse/<key>.`,
      `Then call searchJiraIssuesUsingJql again with the same fields, jql \`${reviewJql(REVIEW_START, reviewRegex)}\` (replace ${REVIEW_START} with the sprint's start date, YYYY-MM-DD, from listJiraBoardSprints; with no active sprint use \`${reviewJql(null, reviewRegex)}\`), and page with nextPageToken until isLast. Of the issues it returns, keep only sub-tasks whose summary matches ${reviewRe} and does not match ${excludeRe} (the JQL may return extra sub-tasks), then add each kept issue whose key is not listed yet. For each review sub-task, also add its Review parent as an entry in "issues" with its full "links" array (key, summary, subtask false, statusCategory, parentKey null, url, links) when its summary matches ${parentRe} and it is not listed yet — also for review sub-tasks already in the sprint, and fetch the parent issue's links if the search result only gives a minimal parent. Then build "related": for each Review parent, take the first relates-to link in its "links" other than the review sub-task or the parent itself, fetch that implement task and all its sub-tasks (including Analyze, with their descriptions); add to "related" only entries whose key is not already listed in "issues" (never add missing or other entries to "issues"), same issue shape; use [] when there are none.`,
      `Overwrite ${file} with JSON in exactly this shape:`,
    ].join(' ')
    : `Step 2 — sprint. Find the active sprint (if there is none, the sprint is null) and every issue in it assigned to me (sub-tasks included). Also add every sub-task assigned to me whose title matches ${reviewRe} and does not match ${excludeRe} and that is not in the sprint: the ones not Done, and the ones that became Done since the sprint start date (with no active sprint, only the ones not Done). For each review sub-task, also add its Review parent to "issues" with its full "links" array when the parent's title matches ${parentRe} and it is not listed yet — also for review sub-tasks already in the sprint, and fetch the parent issue's links if you do not have them yet. Then build "related": for each Review parent, take the first relates-to link in its "links" other than the review sub-task or the parent itself, fetch that implement task and all its sub-tasks (including Analyze, with their descriptions); add to "related" only entries whose key is not already listed in "issues" (never add missing or other entries to "issues"), same issue shape; use [] when there are none. Overwrite ${file} with JSON in exactly this shape:`;
  return [
    'You are running headless: no human can answer questions during this run.',
    ...reach,
    `Step 1 — pending outbox lines. Read ${outbox} (JSON lines; it may not exist). For every line whose "id" has no line in ${done}, do the one thing the line asks for:`,
    worklog,
    transition,
    `  After each line, append one JSON line to ${done}: {"id":"<id>","ok":true} or {"id":"<id>","ok":false,"error":"<short reason>"}. Never apply the same id twice.`,
    sprint,
    SPRINT_SHAPE,
    `Write nothing else into that file. If you cannot read Jira, leave the file unchanged and explain why on stdout.`,
  ].join('\n');
}

// One line of the outbox (worklog or transition) and of the done file, as far as this adapter reads them.
interface OutboxLine {
  id?: string;
  type?: string;
  key?: string;
  to?: string;
  minutes?: number;
  marker?: string;
  at?: string;
}

interface DoneLine {
  id?: string;
  ok?: boolean;
  error?: string;
}

// Lines that do not parse (a half-written append) are skipped, not fatal.
function readJsonLines<T extends object>(file: string): T[] {
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out: T[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const o: unknown = JSON.parse(line);
      if (o && typeof o === 'object') out.push(o as T);
    } catch { /* skip */ }
  }
  return out;
}

export interface AgentAdapter extends JiraAdapter {
  pending(): number;
  pendingTransitions(): Map<string | undefined, string | undefined>;
  syncState(): { syncing: boolean; lastSync: string | null; syncError: string | null; pending: number };
  failures(events: ReadonlyArray<OutboxEventLike | null>): OutboxFailure[];
  retry(id: string): string | null;
  sync(): boolean;
}

export interface AgentOptions {
  file: string;
  // The sync harness, resolved by the composition root. Absent = sync refuses instead of guessing.
  agent?: AgentCli | null;
  skill?: string | null;
  skillDir?: string | null;
  tools?: string[];
  onDone?: () => void;
  mcp?: McpConfig | null;
  // Target status names for a transition, first = preferred.
  doneStatuses?: string[];
  progressStatuses?: string[];
  // Review / parent / exclude rules; defaults match the board's when absent.
  classify?: ClassifyOpts;
}

export function agentAdapter({ file, agent = null, skill, skillDir, tools = [], onDone = () => {}, mcp = null, doneStatuses = DEFAULT_DONE_STATUSES, progressStatuses = DEFAULT_PROGRESS_STATUSES, classify }: AgentOptions): AgentAdapter {
  const dir = path.dirname(file);
  const outbox = path.join(dir, 'worklog-outbox.jsonl');
  const done = path.join(dir, 'worklog-done.jsonl');
  const logFile = path.join(dir, 'sync.log');
  let syncing = false;
  let lastSync: string | null = null;
  let syncError: string | null = null;

  const appendOutbox = (line: object) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(outbox, JSON.stringify(line) + '\n');
  };
  // Worklogs and status changes alike: both wait in the outbox until a sync writes their done line.
  const unfinished = (): OutboxLine[] => {
    const finished = new Set(readJsonLines<OutboxLine>(done).map((d) => d.id));
    return readJsonLines<OutboxLine>(outbox).filter((o) => !finished.has(o.id));
  };
  const pending = () => unfinished().length;
  // issue key -> `to` of its unfinished transition lines (the newest line wins). Used to skip a duplicate queue.
  const pendingTransitions = () => new Map(unfinished().filter((o) => o.type === 'transition').map((o) => [o.key, o.to]));
  // Outbox lines whose sync line reported ok:false. A done line with ok:true (or none) is not a failure.
  const failedLines = (): OutboxFailure[] => {
    const doneById = new Map<string, DoneLine>();
    for (const d of readJsonLines<DoneLine>(done)) if (typeof d.id === 'string') doneById.set(d.id, d);
    const out: OutboxFailure[] = [];
    for (const o of readJsonLines<OutboxLine>(outbox)) {
      if (typeof o.id !== 'string' || typeof o.key !== 'string') continue;
      const result = doneById.get(o.id);
      if (!result || result.ok !== false) continue;
      out.push({
        id: o.id,
        key: o.key,
        type: o.type === 'transition' ? 'transition' : 'worklog',
        ...(typeof o.minutes === 'number' && { minutes: o.minutes }),
        ...(typeof o.to === 'string' && { to: o.to }),
        error: typeof result.error === 'string' && result.error.trim() ? result.error : 'không rõ lý do',
        at: typeof o.at === 'string' ? o.at : '',
      });
    }
    return out;
  };

  return {
    name: 'agent',
    // A sync through MCP tools also lets the skill runs read the tracker; the company skill path does not.
    agentAccess: () => (mcp ? { via: 'tools', tools: [{ kind: 'mcp', server: mcp.server, access: 'read' }], site: mcp.site } : { via: 'none' }),
    async getSprint(): Promise<SprintData> {
      if (!fs.existsSync(file)) throw new Error('Chưa đồng bộ — bấm "Tải lại sprint" để agent lấy sprint từ Jira');
      const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { sprint?: SprintData['sprint']; issues?: unknown; related?: unknown } | null;
      if (!data || !Array.isArray(data.issues)) throw new Error('File sprint sai định dạng: ' + file);
      const related = normaliseIssues(data.related);
      return { sprint: data.sprint || null, issues: normaliseIssues(data.issues), ...(related.length ? { related } : {}) };
    },
    async logWork(key: string, { minutes, started, comment, remainingMinutes, marker }: WorklogInput) {
      const id = crypto.randomUUID();
      appendOutbox({ id, key, minutes, started, comment: markedComment(comment, marker), marker: marker ?? '', remainingMinutes: remainingMinutes ?? null, at: new Date().toISOString() });
      return id;
    },
    // Queued like a worklog; the next sync run applies it (buildSyncPrompt Step 1). Lines with "type" are not worklogs.
    async transition(key: string, to: TransitionTarget) {
      const id = crypto.randomUUID();
      appendOutbox({ id, type: 'transition', key, to, at: new Date().toISOString() });
      return id;
    },
    pending,
    pendingTransitions,
    // The user already dismissed/retried some of these: only the still-open ones are shown.
    failures: (events) => openFailures(failedLines(), events),
    // Retry keeps the payload and its dedupe marker exactly as queued, under a fresh id.
    retry(id: string) {
      const line = readJsonLines<OutboxLine>(outbox).find((o) => o.id === id);
      if (!line) return null;
      const newId = crypto.randomUUID();
      appendOutbox({ ...line, id: newId, at: new Date().toISOString() });
      return newId;
    },
    syncState: () => ({ syncing, lastSync, syncError, pending: pending() }),
    // Returns false when a sync is already running or the harness cannot grant what the sync needs; otherwise starts one and returns true at once.
    sync() {
      if (syncing) return false;
      if (!agent) {
        syncError = 'Chưa cấu hình Agent CLI cho lượt đồng bộ Jira';
        onDone();
        return false;
      }
      fs.mkdirSync(dir, { recursive: true });
      // Neutral grants: an mcp server for the MCP path, else the skill folder the run may read.
      const grants: ToolGrant[] = mcp
        ? [{ kind: 'mcp', server: mcp.server, access: 'write' }]
        : skillDir ? [{ kind: 'skill-dir', path: skillDir }] : [];
      const req: AgentRunRequest = {
        prompt: buildSyncPrompt({ file, outbox, done, skill, skillDir, mcp, doneStatuses, progressStatuses, classify }),
        model: null,
        profile: null,
        session: null,
        grants,
        nativeTools: tools,
        cwd: { path: dir, isRepo: false },
        purpose: 'tracker-sync',
      };
      const cmd = agent.command(req, process.platform);
      // The adapter cannot honour a grant: report it instead of running without the Jira write tools.
      if ('unsupported' in cmd) {
        syncError = `Harness ${agent.name} không dùng được: ${cmd.unsupported}`;
        onDone();
        return false;
      }
      // A synchronous spawn throw (bad command) leaves nothing marked as running.
      const child = spawn(cmd.cmd, cmd.args, { cwd: dir, env: agent.childEnv(cmd.env), windowsVerbatimArguments: !!cmd.verbatim, windowsHide: true });
      syncing = true;
      const mtime = () => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
      const before = mtime();
      const log = fs.createWriteStream(logFile, { flags: 'w' });
      let timedOut = false;
      let finished = false;
      // Harnesses that print JSON events keep the agent text in sync.log, like the runner's log.
      const logLine = agent.parse.logLine;
      let lineBuf = '';
      const flushStdout = () => {
        if (logLine && lineBuf) {
          const text = logLine(lineBuf);
          if (text != null && text !== '') log.write(text + '\n');
        }
        lineBuf = '';
      };
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, SYNC_TIMEOUT_MS);
      const finish = (code: number | null, error?: string) => {
        if (finished) return; // 'error' and 'close' can both fire
        finished = true;
        clearTimeout(timer);
        syncing = false;
        lastSync = new Date().toISOString();
        if (timedOut) syncError = 'Quá 10 phút, đã dừng';
        else if (error) syncError = error;
        else if (code !== 0) syncError = `Agent lỗi (exit ${code}) — xem ${logFile}`;
        // Exit 0 without touching the file = the agent could not read Jira (it explains why in the log).
        else syncError = mtime() === before ? `Agent không cập nhật file sprint — xem ${logFile}` : null;
        flushStdout();
        log.end();
        onDone();
      };
      child.stdout.on('data', (chunk: Buffer | string) => {
        if (finished) return;
        if (!logLine) return log.write(chunk);
        lineBuf += chunk;
        const lines = lineBuf.split('\n');
        lineBuf = lines.pop() ?? '';
        for (const line of lines) {
          const text = logLine(line);
          if (text != null && text !== '') log.write(text + '\n');
        }
      });
      child.stdout.on('end', flushStdout);
      child.stderr.pipe(log, { end: false });
      child.stdin.on('error', () => {}); // agent may exit before reading the prompt
      child.stdin.end(req.prompt);
      child.on('error', (e) => finish(-1, e.message));
      child.on('close', (code) => finish(code));
      return true;
    },
  };
}
