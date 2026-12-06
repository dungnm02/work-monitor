// Every environment variable the server reads, parsed once. Modules take the part of Config they need; none reads env.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePhases, type ClassifyOpts, type WipConfig } from './board/board.ts';
import { contextRoot } from './context/task-context.ts';
import { CODE_HOST_KINDS, type CodeHostKind } from './ports/code-host.ts';
import { EDITOR_KINDS, type EditorKind } from './ports/editor.ts';
import { eventsPath } from '../../lib/events.js';
import type { RunnerConfig } from './runner/index.ts';

// The monitor/ folder (this file is in server/src).
export const MONITOR_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface McpConfig {
  server: string;
  site: string;
  boardId: string;
  startField: string;
}

// The Jira adapter to build: JIRA_ADAPTER picks the kind; mcp is an agent run with the Atlassian MCP.
export type JiraConfig =
  | { kind: 'agent'; file: string; harness: string; skill: string | null; skillDir: string | null; tools: string[]; mcp: McpConfig | null }
  | { kind: 'script'; sprint?: string; worklog?: string; transition?: string; context?: string; timeoutMs: number }
  | { kind: 'rest'; base?: string; email?: string; token?: string; boardId?: string; startField?: string }
  | { kind: 'mock'; file?: string };

// The documentation source to build: DOCS picks the kind; Confluence falls back to the Jira site by default.
export type DocsConfig =
  | { kind: 'confluence-rest'; base?: string; email?: string; token?: string }
  | { kind: 'script'; page?: string; timeoutMs: number }
  | { kind: 'none' };

// The editor adapter to build: EDITOR_KIND picks the kind; RUNNER_EDITOR still maps to command until S7.
export interface EditorConfig {
  kind: EditorKind;
  command: string; // command kind only
  terminal: string | null; // terminal for a terminal editor
}

export interface Config {
  port: number;
  eventsPath: string;
  wip: WipConfig;
  stallMin: number;
  classify: ClassifyOpts;
  jiraBaseUrl: string | undefined;
  jira: JiraConfig;
  docs: DocsConfig;
  codeHost: CodeHostKind;
  editor: EditorConfig;
  jiraPollMs: number;
  contextRoot: string;
  webDist: string;
  // WORK_MONITOR_WEB_DIST is set (tests): the server then skips the startup build.
  webDistOverride: boolean;
  runner: RunnerConfig | null;
}

// Minutes from env: non-positive, NaN or empty -> the default.
const positiveOr = (v: string | undefined, dflt: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : dflt;
};

// JIRA_PHASES overrides the sub-task phases on the card; a bad value is ignored (defaults stay).
function phasesFromEnv(raw: string | undefined) {
  if (!raw) return undefined;
  try { return parsePhases(raw); } catch (e) {
    console.warn(`JIRA_PHASES ignored, using defaults: ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }
}

// Seconds from the env -> ms. A value that is not a positive number (NaN, 0, negative) means the 60 s default.
function scriptTimeoutMs(value: string | undefined): number {
  const sec = Number(value);
  return (Number.isFinite(sec) && sec > 0 ? sec : 60) * 1000;
}

// JIRA_ADAPTER=mcp: the sync run reaches Jira through the Atlassian MCP; the site and board come from env, no token.
// The server name is the one the user gave in their MCP config; the S7 rename to TRACKER_AGENT_TOOLS comes later.
function mcpConfig(env: NodeJS.ProcessEnv): McpConfig {
  for (const k of ['JIRA_BASE_URL', 'JIRA_BOARD_ID']) {
    if (!env[k]) throw new Error(`Thiếu biến môi trường ${k}`);
  }
  return { server: env.JIRA_MCP_SERVER || 'atlassian', site: new URL(env.JIRA_BASE_URL as string).host, boardId: env.JIRA_BOARD_ID as string, startField: env.JIRA_START_FIELD || 'customfield_10015' };
}

export function jiraConfigFromEnv(env: NodeJS.ProcessEnv = process.env): JiraConfig {
  if (env.JIRA_ADAPTER === 'agent' || env.JIRA_ADAPTER === 'mcp') {
    // mcp: the same agent adapter (name stays 'agent'), with the headless run reaching Jira through the Atlassian MCP.
    const mcp = env.JIRA_ADAPTER === 'mcp' ? mcpConfig(env) : null;
    return {
      kind: 'agent',
      file: env.JIRA_SPRINT_FILE || path.join(os.homedir(), '.work-monitor', 'sprint.json'),
      harness: env.JIRA_SYNC_HARNESS || env.RUNNER_HARNESS || 'claude',
      skill: mcp ? null : env.JIRA_SYNC_SKILL || null,
      skillDir: mcp ? null : env.JIRA_SYNC_SKILL_DIR || null,
      tools: (env.JIRA_SYNC_TOOLS || '').split(/\s+/).filter(Boolean),
      mcp,
    };
  }
  if (env.JIRA_ADAPTER === 'script') {
    return {
      kind: 'script',
      sprint: env.JIRA_SCRIPT_SPRINT,
      worklog: env.JIRA_SCRIPT_WORKLOG,
      transition: env.JIRA_SCRIPT_TRANSITION,
      context: env.JIRA_SCRIPT_CONTEXT,
      timeoutMs: scriptTimeoutMs(env.JIRA_SCRIPT_TIMEOUT_SECONDS),
    };
  }
  if ((env.JIRA_ADAPTER || 'mock') === 'rest') {
    return { kind: 'rest', base: env.JIRA_BASE_URL, email: env.JIRA_EMAIL, token: env.JIRA_TOKEN, boardId: env.JIRA_BOARD_ID, startField: env.JIRA_START_FIELD || undefined };
  }
  return { kind: 'mock', file: env.JIRA_MOCK_FILE || undefined };
}

// Every cross-group default for DOCS/CONFLUENCE_* is written here only (docs/11 section 5).
export function docsConfigFromEnv(env: NodeJS.ProcessEnv = process.env): DocsConfig {
  const kind = env.DOCS || (env.JIRA_ADAPTER === 'rest' ? 'confluence-rest' : env.DOCS_SCRIPT_PAGE ? 'script' : 'none');
  switch (kind) {
    case 'confluence-rest':
      return {
        kind,
        base: env.CONFLUENCE_BASE_URL || env.JIRA_BASE_URL,
        email: env.CONFLUENCE_EMAIL || env.JIRA_EMAIL,
        token: env.CONFLUENCE_TOKEN || env.JIRA_TOKEN,
      };
    case 'script':
      return { kind, page: env.DOCS_SCRIPT_PAGE, timeoutMs: scriptTimeoutMs(env.JIRA_SCRIPT_TIMEOUT_SECONDS) };
    case 'none':
      return { kind };
    default:
      throw new Error(`DOCS không hợp lệ: ${kind} (confluence-rest | script | none)`);
  }
}

// CODE_HOST picks the code host adapter; none is the default, so no gh is required to run the board.
export function codeHostKindFromEnv(env: NodeJS.ProcessEnv = process.env): CodeHostKind {
  const raw = env.CODE_HOST || 'none';
  if (!(CODE_HOST_KINDS as readonly string[]).includes(raw)) {
    throw new Error(`CODE_HOST không hợp lệ: ${raw} (${CODE_HOST_KINDS.join(' | ')})`);
  }
  return raw as CodeHostKind;
}

// EDITOR_KIND picks the adapter; RUNNER_EDITOR still maps to command + EDITOR_COMMAND until S7.
export function editorConfigFromEnv(env: NodeJS.ProcessEnv = process.env): EditorConfig {
  const raw = env.EDITOR_KIND || (env.RUNNER_EDITOR ? 'command' : 'vscode');
  if (!(EDITOR_KINDS as readonly string[]).includes(raw)) {
    throw new Error(`EDITOR_KIND không hợp lệ: ${raw} (${EDITOR_KINDS.join(' | ')})`);
  }
  return {
    kind: raw as EditorKind,
    command: env.EDITOR_COMMAND || env.RUNNER_EDITOR || 'code',
    terminal: env.EDITOR_TERMINAL || null,
  };
}

export function runnerConfigFromEnv(env: NodeJS.ProcessEnv = process.env): RunnerConfig | null {
  if (!env.RUNNER_REPO) return null;
  const repo = path.resolve(env.RUNNER_REPO);
  return {
    repo,
    base: env.RUNNER_BASE_BRANCH || 'main',
    worktreeRoot: path.resolve(env.RUNNER_WORKTREE_ROOT || path.join(path.dirname(repo), path.basename(repo) + '-worktrees')),
    // Claude Code by default (home); the company laptop sets RUNNER_HARNESS=gemini.
    harness: env.RUNNER_HARNESS || 'claude',
    // Same harness, fresh headless session, unless a second harness is configured for cross-review.
    reviewHarness: env.RUNNER_REVIEW_HARNESS || env.RUNNER_HARNESS || 'claude',
    // Repo root is the parent of monitor/.
    skillsDir: path.resolve(env.RUNNER_SKILLS_DIR || path.join(MONITOR_DIR, '..', '.agents', 'skills')),
    // Untracked / gitignored rule and skill files of RUNNER_REPO, copied into each task worktree before every run.
    localFiles: (env.RUNNER_LOCAL_FILES || '').split(/\s+/).filter(Boolean),
    // Comma-separated: tool patterns contain spaces, e.g. "Bash(npm test *),WebFetch".
    extraTools: (env.RUNNER_EXTRA_TOOLS || '').split(',').map((t) => t.trim()).filter(Boolean),
    // Task context cache: copied into each task worktree before a run (WORK_MONITOR_CONTEXT_DIR overrides, for tests).
    contextRoot: contextRoot(env),
    // Comma-separated git pathspec globs hidden from every diff; .agent-work is always hidden (diffExcludes).
    diffIgnore: (env.DIFF_IGNORE || '').split(',').map((p) => p.trim()).filter((p) => p && !p.startsWith(':')),
    // Per-agent harness / model / enabled, set from the board's ⚙ Agents dialog.
    agentsFile: path.resolve(env.RUNNER_AGENTS_FILE || path.join(os.homedir(), '.work-monitor', 'agents.json')),
    // OpenCode only: --auto approves everything its config does not explicitly deny.
    opencodeAuto: env.RUNNER_OPENCODE_AUTO === '1',
    // Silent for this many minutes -> the board warns (never kills). Hard timeout -> the run is killed.
    silentMin: positiveOr(env.RUNNER_SILENT_MIN, 10),
    timeoutMin: positiveOr(env.RUNNER_TIMEOUT_MIN, 60),
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const jira = jiraConfigFromEnv(env);
  const webOverride = env.WORK_MONITOR_WEB_DIST;
  return {
    port: Number(env.WORK_MONITOR_PORT || 4317),
    eventsPath: eventsPath(env),
    wip: { limit: Number(env.WIP_LIMIT || 2), reviewLimit: Number(env.WIP_REVIEW_LIMIT || 1) },
    // Minutes an interactive AI session may stay without a new message before the card warns (warning only).
    stallMin: Number(env.WATCH_STALL_MIN) > 0 ? Number(env.WATCH_STALL_MIN) : 20,
    classify: {
      reviewRegex: new RegExp(env.JIRA_REVIEW_REGEX || 'review', 'i'),
      parentReviewRegex: new RegExp(env.JIRA_PARENT_REVIEW_REGEX || '^review', 'i'),
      excludeRegex: new RegExp(env.JIRA_EXCLUDE_REGEX || 'fix', 'i'),
      phases: phasesFromEnv(env.JIRA_PHASES),
    },
    jiraBaseUrl: env.JIRA_BASE_URL,
    jira,
    docs: docsConfigFromEnv(env),
    codeHost: codeHostKindFromEnv(env),
    editor: editorConfigFromEnv(env),
    jiraPollMs: Number(env.JIRA_POLL_SECONDS || (jira.kind === 'mock' || jira.kind === 'agent' ? 10 : 300)) * 1000,
    contextRoot: contextRoot(env),
    webDist: path.resolve(webOverride || path.join(MONITOR_DIR, 'web', 'dist')),
    webDistOverride: !!webOverride,
    runner: runnerConfigFromEnv(env),
  };
}
