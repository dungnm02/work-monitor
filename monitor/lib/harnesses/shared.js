// @ts-check
// Helpers shared by the harness adapters. Kept apart from index.js so an adapter can require them without a cycle.
'use strict';

/**
 * What a run may use, in neutral terms; each adapter translates or rejects it (docs/07 section 3).
 * @typedef {{ kind: 'shell', command: 'verify' | 'git-read' | 'dev' }
 *   | { kind: 'mcp', server: string, access: 'read' | 'write' }
 *   | { kind: 'skill-dir', path: string }} ToolGrant
 */

/**
 * Neutral run request an adapter turns into its own CLI flags (docs/07 section 3).
 * @typedef {object} AdapterRun
 * @property {string} query constant text; the real prompt always goes through stdin
 * @property {string | null} model
 * @property {{ id: string, resume: boolean } | null} session
 * @property {ToolGrant[]} grants what the run may use
 * @property {string[]} [nativeTools] tool names in the harness's own format (user-written)
 * @property {boolean} [repo] false when the cwd is not a git repo (the Jira sync run)
 * @property {boolean} [sync] true for the Jira sync run
 * @property {string | null} [agent] OpenCode agent name
 * @property {boolean} [opencodeAuto] OpenCode --auto
 */

/**
 * Spawn spec returned by `command()`.
 * @typedef {{ cmd: string, args: string[], env?: Record<string, string>, verbatim?: boolean }} SpawnSpec
 */

/**
 * The harness's hook input (JSON on stdin). Each adapter reads only its own field names.
 * @typedef {Record<string, any>} HookInput
 */

/**
 * The harness's hook system (docs/07 section 4). Absent when the harness has no command hooks.
 * @typedef {object} HarnessHook
 * @property {(env: NodeJS.ProcessEnv, home: string) => string} file absolute path of the settings file the installer edits
 * @property {Record<string, 'prompt' | 'waiting' | 'stop'>} events native hook_event_name -> neutral event
 * @property {(input: HookInput) => boolean} [permission] is this 'waiting' event a permission request
 * @property {number} timeout in the harness's own unit (claude / codex: seconds, gemini: milliseconds)
 * @property {string} stdout '' or '{}': what the hook prints
 * @property {object} [extra] extra fields on the installed handler object
 * @property {string[]} [legacyMarks] older command substrings that also count as ours
 */

/**
 * Harness adapter: one per agent CLI. Contract in docs/07-harness-adapters.md section 3 and in harnesses/index.js.
 * @typedef {object} HarnessAdapter
 * @property {string} name
 * @property {string} bin
 * @property {{ scoped: boolean, inspect?: string }} [permissions]
 * @property {{ mcp: 'by-name' | 'own-config' | 'none' }} capabilities
 * @property {boolean | 'harness'} [sessions]
 * @property {(output: string) => string | null} [sessionId] only with sessions: 'harness'
 * @property {(text: string, id: string) => boolean} [sessionNotFound]
 * @property {(text: string) => { resets: string | null } | null} [usageLimit]
 * @property {(text: string) => { input: number, output: number, cacheRead: number } | null} [usage]
 * @property {boolean} [inlineSkill]
 * @property {(line: string) => string | null} [logLine] the log line for one output line, null to drop it
 * @property {(run: AdapterRun, platform: NodeJS.Platform) => SpawnSpec | { unsupported: string }} command
 * @property {HarnessHook} [hook]
 */

// The prompt never goes on the command line: it is written to the child's stdin. This constant only tells the CLI to read stdin.
const QUERY = 'Follow the instructions given on stdin exactly.';

// Build a spawn spec. On Windows, npm-installed CLIs are .cmd shims that need cmd.exe; our args are constants, so quoting them here is safe.
/**
 * @param {string} bin
 * @param {string[]} args
 * @param {NodeJS.Platform} platform
 * @param {Record<string, string>} [env]
 * @returns {SpawnSpec}
 */
function shim(bin, args, platform, env) {
  /** @type {SpawnSpec} */
  const spec = platform === 'win32'
    ? { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${[bin, ...args].map((a) => (/[\s()]/.test(a) ? `"${a}"` : a)).join(' ')}"`], verbatim: true }
    : { cmd: bin, args };
  if (env !== undefined) spec.env = env;
  return spec;
}

// Env for a child process: the parent's env minus the board's own Jira credentials (JIRA_*), then `extra` on top.
// Harness auth variables (API keys, OAuth tokens, gateway tokens, GH_TOKEN...) pass through.
const DROP_ENV = /^JIRA_/i;
/**
 * @param {Record<string, string> | undefined} extra
 * @param {NodeJS.ProcessEnv} [source]
 * @returns {Record<string, string>}
 */
function childEnv(extra, source = process.env) {
  /** @type {Record<string, string>} */
  const env = {};
  for (const [k, v] of Object.entries(source)) {
    if (DROP_ENV.test(k) || v === undefined) continue;
    env[k] = v;
  }
  return { ...env, ...(extra || {}) };
}

// Folders a run may read: one per skill-dir grant.
/** @param {ToolGrant[] | undefined} grants @returns {string[]} */
const skillDirs = (grants) => (grants || []).flatMap((g) => (g.kind === 'skill-dir' ? [g.path] : []));

module.exports = { QUERY, shim, childEnv, skillDirs };
