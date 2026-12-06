// Jira adapters: one interface, four implementations (rest, mock, script, agent), picked by JIRA_ADAPTER.
// getSprint -> { sprint, issues: [raw issue] }; the raw issue shape is RawIssue in board/board.ts.
import type { RawIssue, Sprint } from '../board/board.ts';
import type { ContextComment, ContextPage } from '../context/task-context.ts';
import type { AgentTrackerAccess } from '../ports/issue-tracker.ts';
import { jiraConfigFromEnv, type JiraConfig } from '../config.ts';
import { agentAdapter } from './agent.ts';
import { mockAdapter } from './mock.ts';
import { restAdapter } from './rest.ts';
import { scriptAdapter } from './script.ts';

export { mockAdapter } from './mock.ts';
export { restAdapter, toRaw } from './rest.ts';

export type TransitionTarget = 'indeterminate' | 'done';

export interface SprintData {
  sprint: Sprint | null;
  issues: RawIssue[];
}

// What getContext returns: the description, comments and pages of the task (never partial).
export interface AdapterContext {
  description: string | null;
  comments: ContextComment[];
  pages: ContextPage[];
}

export interface WorklogInput {
  minutes: number;
  started?: string;
  comment?: string;
  remainingMinutes?: number | null;
}

// What the board needs from any Jira source. getContext is optional: only some adapters can fetch it.
export interface JiraAdapter {
  name: string;
  getSprint(): Promise<SprintData>;
  logWork(key: string, worklog: WorklogInput): Promise<void>;
  transition(key: string, to: TransitionTarget): Promise<void>;
  getContext?(key: string): Promise<AdapterContext>;
  // Agent adapter only: the board's sync button, its state, and the transitions waiting in the outbox.
  sync?(): boolean;
  syncState?(): { syncing: boolean; lastSync: string | null; syncError: string | null; pending: number };
  pendingTransitions?(): Map<string | undefined, string | undefined>;
  // How an agent run may reach the tracker: from the context files, through granted tools, or not at all.
  agentAccess(): AgentTrackerAccess;
}

export function adapterFromConfig(cfg: JiraConfig, opts: { onDone?: () => void } = {}): JiraAdapter {
  switch (cfg.kind) {
    case 'agent':
      return agentAdapter({ file: cfg.file, harness: cfg.harness, skill: cfg.skill, skillDir: cfg.skillDir, tools: cfg.tools, onDone: opts.onDone, mcp: cfg.mcp });
    case 'script':
      return scriptAdapter({ sprint: cfg.sprint, worklog: cfg.worklog, transition: cfg.transition, context: cfg.context, timeoutMs: cfg.timeoutMs });
    case 'rest':
      return restAdapter({ base: cfg.base, email: cfg.email, token: cfg.token, boardId: cfg.boardId, startField: cfg.startField });
    case 'mock':
      return mockAdapter(cfg.file);
  }
}

// Doctor and the tests build an adapter straight from an env object.
export function adapterFromEnv(env: NodeJS.ProcessEnv = process.env, opts: { onDone?: () => void } = {}): JiraAdapter {
  return adapterFromConfig(jiraConfigFromEnv(env), opts);
}
