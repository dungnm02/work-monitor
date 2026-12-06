// Issue tracker port (Jira). Adapters: rest, script, agent, mock (docs/11-external-services.md 4.1).
import type { RawIssue, Sprint } from '../board/board.ts';
import type { ContextComment } from '../context/task-context.ts';
import type { ToolGrant } from './agent-cli.ts';

export interface WorklogInput {
  minutes: number;
  started?: string;
  comment?: string;
  remainingMinutes?: number | null;
  // Dedupe marker `wm:<8 hex>`, appended to the Jira comment as `[wm:xxxxxxxx]`.
  marker?: string;
}

// How an agent may reach the tracker: from the context files, through tools it is granted, or not at all.
export type AgentTrackerAccess =
  | { via: 'context-files' }
  | { via: 'tools'; tools: ToolGrant[]; site: string | null }
  | { via: 'none' };

// The tray under the sync button: the run started, or it did not because one is already running.
export interface SyncHandle {
  started: boolean;
}

// The tracker part of a task's context. Links and Confluence pages are found by the core (context/).
export interface IssueContext {
  description: string | null;
  comments: ContextComment[];
}

export interface IssueTracker {
  readonly kind: 'rest' | 'script' | 'agent' | 'mock';
  readonly capabilities: {
    write: 'direct' | 'queued'; // queued = sent on the next sync (agent)
    issueContext: boolean; // getIssueContext is usable
    sync: boolean; // a sync button exists (agent)
  };
  getSprint(): Promise<{ sprint: Sprint | null; issues: RawIssue[] }>;
  logWork(key: string, w: WorklogInput): Promise<void>;
  transition(key: string, to: 'indeterminate' | 'done'): Promise<void>;
  getIssueContext?(key: string): Promise<IssueContext>;
  sync?(): SyncHandle; // only when capabilities.sync
  agentAccess(): AgentTrackerAccess;
}
