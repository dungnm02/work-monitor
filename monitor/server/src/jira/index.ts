// Jira adapters: one interface, four implementations (rest, mock, script, agent), picked by JIRA_ADAPTER.
// getSprint -> { sprint, issues: [raw issue] }; the raw issue shape is RawIssue in board/board.ts.
import os from 'node:os';
import path from 'node:path';
import type { RawIssue, Sprint } from '../board/board.ts';
import type { ContextComment, ContextPage } from '../context/task-context.ts';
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
}

// Seconds from the env -> ms. A value that is not a positive number (NaN, 0, negative) means the 60 s default.
function scriptTimeoutMs(value: string | undefined): number {
  const sec = Number(value);
  return (Number.isFinite(sec) && sec > 0 ? sec : 60) * 1000;
}

// JIRA_ADAPTER=mcp: the sync run reaches Jira through the Atlassian MCP; the site and board come from env, no token.
function mcpConfig(env: NodeJS.ProcessEnv): { site: string; boardId: string; startField: string } {
  for (const k of ['JIRA_BASE_URL', 'JIRA_BOARD_ID']) {
    if (!env[k]) throw new Error(`Thiếu biến môi trường ${k}`);
  }
  return { site: new URL(env.JIRA_BASE_URL as string).host, boardId: env.JIRA_BOARD_ID as string, startField: env.JIRA_START_FIELD || 'customfield_10015' };
}

export function adapterFromEnv(env: NodeJS.ProcessEnv = process.env, opts: { onDone?: () => void } = {}): JiraAdapter {
  if (env.JIRA_ADAPTER === 'agent' || env.JIRA_ADAPTER === 'mcp') {
    // mcp: the same agent adapter (name stays 'agent'), with the headless run reaching Jira through the Atlassian MCP.
    const mcp = env.JIRA_ADAPTER === 'mcp' ? mcpConfig(env) : null;
    return agentAdapter({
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
    return scriptAdapter({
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
