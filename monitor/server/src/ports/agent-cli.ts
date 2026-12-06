// Agent CLI port. Adapters: claude, gemini, codex, opencode (docs/11-external-services.md 4.3, docs/07).
//
// SpawnSpec and HarnessHook mirror the JSDoc types in the harness adapters. They are re-declared here
// because this port must not import the adapters (architecture rule, docs/11 section 7).
export type SpawnSpec = {
  cmd: string;
  args: string[];
  env?: Record<string, string>;
  verbatim?: boolean;
};

// Neutral permissions the runner asks for; each adapter translates them to its own CLI syntax.
export type ToolGrant =
  | { kind: 'shell'; command: 'verify' | 'git-read' | 'dev' }
  | { kind: 'mcp'; server: string; access: 'read' | 'write' }
  | { kind: 'skill-dir'; path: string };

export interface AgentRunRequest {
  prompt: string; // always through stdin, never in args
  model: string | null;
  profile: string | null; // OpenCode --agent
  session: { id: string; resume: boolean } | null;
  grants: ToolGrant[];
  // Tool names in the harness's own format, written by the user (RUNNER_EXTRA_TOOLS / TRACKER_AGENT_NATIVE_TOOLS).
  nativeTools: string[];
  cwd: { path: string; isRepo: boolean };
  purpose: 'skill' | 'tracker-sync'; // tracker-sync: no skill tool block-list
  options?: { opencodeAuto?: boolean };
}

// The harness's command hooks (docs/07 section 4). Absent when the harness has no command hooks.
export interface HarnessHook {
  file(env: NodeJS.ProcessEnv, home: string): string;
  events: Record<string, 'prompt' | 'waiting' | 'stop'>;
  permission?(input: Record<string, unknown>): boolean;
  timeout: number; // harness's own unit (claude / codex: seconds, gemini: milliseconds)
  stdout: string; // '' or '{}'
  extra?: object;
  legacyMarks?: string[];
}

export interface AgentCli {
  readonly name: string;
  readonly capabilities: {
    enforcesGrants: boolean; // the CLI applies grants through command-line flags
    mcp: 'by-name' | 'own-config' | 'none';
    sessions: 'runner-id' | 'harness-id' | 'none';
    readsOutsideCwd: boolean; // false = the prompt inlines SKILL.md
  };
  command(req: AgentRunRequest, platform: NodeJS.Platform): SpawnSpec | { unsupported: string };
  // The child environment for a spawn: the parent's, minus the board's own Jira credentials.
  childEnv(extra?: Record<string, string>, source?: NodeJS.ProcessEnv): Record<string, string>;
  parse: {
    sessionId?(output: string): string | null;
    sessionNotFound?(text: string, id: string): boolean;
    usageLimit?(text: string): { resets: string | null } | null;
    usage?(text: string): { input: number; output: number; cacheRead: number } | null;
    logLine?(line: string): string | null;
  };
  hook?: HarnessHook;
}

// The harnesses this board can run, resolved by the composition root. get() throws ServiceError 'not-found'.
export interface AgentCliRegistry {
  names(): string[];
  get(name: string): AgentCli;
}
