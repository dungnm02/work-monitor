// Tracker adapters: one interface, four implementations (rest, mock, script, agent), picked by TRACKER.
// getSprint -> { sprint, issues: [raw issue] }; the raw issue shape is RawIssue in board/board.ts.
import type { RawIssue, Sprint } from '../board/board.ts';
import type { OutboxEventLike } from '../board/time.ts';
import type { AgentCli } from '../ports/agent-cli.ts';
import type { AgentTrackerAccess, IssueContext } from '../ports/issue-tracker.ts';
import { jiraConfigFromEnv, type JiraConfig } from '../config.ts';
import { agentAdapter } from './agent.ts';
import { mockAdapter } from './mock.ts';
import { restAdapter } from './rest.ts';
import { scriptAdapter } from './script.ts';

export { mockAdapter } from './mock.ts';
export { restAdapter, toRaw } from './rest.ts';

export type TransitionTarget = 'indeterminate' | 'done';

// A review regex can become a Jira full-text term only when it is a simple phrase: strip a leading ^, a trailing $
// and every \b, and keep the rest when it is only Unicode letters/numbers and spaces (Jira treats . and - specially).
export function reviewSummaryTerm(reviewRegex: RegExp): string | null {
  const term = reviewRegex.source.replace(/^\^/, '').replace(/\$$/, '').replace(/\\b/g, '').trim();
  return term && /^[\p{L}\p{N} ]+$/u.test(term) ? term : null;
}

// Review sub-tasks of mine outside the sprint (docs/13 §4). The sprint start is a YYYY-MM-DD string, or null with no active
// sprint (then only the open ones). Only fields the company Jira Server/DC has (statusCategoryChangedDate is Cloud-only):
// resolved is the Done date when the workflow sets a resolution, updated catches a Done without one (docs/15 K1).
export function reviewJql(sprintStart: string | null, reviewRegex: RegExp = /\breview\b/i): string {
  const open = 'statusCategory != Done';
  const clause = sprintStart ? `(${open} OR resolved >= "${sprintStart}" OR updated >= "${sprintStart}")` : open;
  const term = reviewSummaryTerm(reviewRegex);
  const summary = term ? `summary ~ "${term}" AND ` : '';
  return `assignee = currentUser() AND issuetype in subTaskIssueTypes() AND ${summary}${clause}`;
}

export interface SprintData {
  sprint: Sprint | null;
  issues: RawIssue[];
  // Linked implement tasks and their sub-tasks for peer review context; never shown as cards.
  related?: RawIssue[];
}

export interface WorklogInput {
  minutes: number;
  started?: string;
  comment?: string;
  remainingMinutes?: number | null;
  // Dedupe marker `wm:<8 hex>`: appended to the Jira comment as `[wm:xxxxxxxx]`, checked before logging again.
  marker?: string;
}

// The Jira comment with its dedupe marker at the end: "did it [wm:ab12cd34]", or just "[wm:ab12cd34]".
export function markedComment(comment: string | null | undefined, marker: string | null | undefined): string {
  const text = comment || '';
  if (!marker) return text;
  return text ? `${text} [${marker}]` : `[${marker}]`;
}

// A queued Jira write whose sync run reported ok:false. The board shows it and lets the user retry or dismiss it.
export interface OutboxFailure {
  id: string;
  key: string;
  type: 'worklog' | 'transition';
  minutes?: number;
  to?: string;
  error: string;
  at: string;
}

// What the board needs from any Jira source. getIssueContext is optional: only some adapters can fetch it.
export interface JiraAdapter {
  name: string;
  getSprint(): Promise<SprintData>;
  // The outbox line id when the adapter queues the write (agent); undefined when it wrote to Jira directly.
  logWork(key: string, worklog: WorklogInput): Promise<string | undefined>;
  transition(key: string, to: TransitionTarget): Promise<string | undefined>;
  getIssueContext?(key: string): Promise<IssueContext>;
  // Agent adapter only: the board's sync button, its state, and the transitions waiting in the outbox.
  sync?(): boolean;
  syncState?(): { syncing: boolean; lastSync: string | null; syncError: string | null; pending: number };
  pendingTransitions?(): Map<string | undefined, string | undefined>;
  // Failed outbox lines still worth showing (dismissed and retried ones are filtered by the events).
  failures?(events: ReadonlyArray<OutboxEventLike | null>): OutboxFailure[];
  // Queue the failed line's payload again under a new id; null when the id is unknown.
  retry?(id: string): string | null;
  // How an agent run may reach the tracker: from the context files, through granted tools, or not at all.
  agentAccess(): AgentTrackerAccess;
}

export function adapterFromConfig(cfg: JiraConfig, opts: { onDone?: () => void; agent?: AgentCli } = {}): JiraAdapter {
  switch (cfg.kind) {
    case 'agent':
      return agentAdapter({
        file: cfg.file,
        agent: opts.agent,
        skill: cfg.skill,
        skillDir: cfg.skillDir,
        tools: cfg.tools,
        onDone: opts.onDone,
        mcp: cfg.mcp,
        doneStatuses: cfg.doneStatuses,
        progressStatuses: cfg.progressStatuses,
        classify: cfg.classify,
      });
    case 'script':
      return scriptAdapter({ sprint: cfg.sprint, worklog: cfg.worklog, transition: cfg.transition, context: cfg.context, timeoutMs: cfg.timeoutMs });
    case 'rest':
      return restAdapter({
        base: cfg.base,
        email: cfg.email,
        token: cfg.token,
        boardId: cfg.boardId,
        startField: cfg.startField,
        doneStatuses: cfg.doneStatuses,
        progressStatuses: cfg.progressStatuses,
        classify: cfg.classify,
      });
    case 'mock':
      return mockAdapter(cfg.file, undefined, cfg.failures);
  }
}

// Doctor and the tests build an adapter straight from an env object. Agent mode without an injected CLI still reads
// sprint.json; sync() refuses with a clear error instead of guessing a harness.
export function adapterFromEnv(env: NodeJS.ProcessEnv = process.env, opts: { onDone?: () => void; agent?: AgentCli } = {}): JiraAdapter {
  return adapterFromConfig(jiraConfigFromEnv(env), opts);
}
