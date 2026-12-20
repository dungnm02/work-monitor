// Script Jira adapter: the client writes three commands (sprint, worklog, transition) and this adapter runs them.
// Contract: docs/08-jira-scripts.md. Design: docs/superpowers/specs/2026-12-01-jira-script-adapter-design.md
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import type { ContextComment } from '../context/task-context.ts';
import type { IssueContext } from '../ports/issue-tracker.ts';
import { normaliseIssues } from './agent.ts';
import { markedComment, type JiraAdapter, type SprintData, type TransitionTarget, type WorklogInput } from './index.ts';

const DEFAULT_TIMEOUT_MS = 60000;
const MAX_ERROR_CHARS = 300;

export interface ScriptConfig {
  sprint?: string;
  worklog?: string;
  transition?: string;
  context?: string;
  timeoutMs?: number;
}

// Kill the shell and the script it started: a timed-out write must not finish in Jira after we reported failure.
// Windows: cmd.exe children need taskkill /T. POSIX: the child leads its own process group (detached), so kill the group.
function killTree(child: ChildProcess): void {
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else {
    try { process.kill(-(child.pid as number), 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

// Runs one command through the OS shell with a single JSON object on stdin. Resolves with stdout on exit 0.
// Settles once: spawn 'error' and 'close' can both fire, and the timeout can race the child's exit.
function run(cmd: string | undefined, varName: string, input: unknown, timeoutMs: number): Promise<string> {
  if (!cmd) return Promise.reject(new Error(`Chưa cấu hình ${varName}`));
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, { shell: true, env: process.env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const settle = <T>(fn: (value: T) => void, value: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    // Always consume both streams so a chatty script cannot block on a full pipe.
    child.stdout.on('data', (d: Buffer) => { stdout += d; });
    child.stderr.on('data', (d: Buffer) => { stderr += d; });
    // A script may exit before reading stdin: EPIPE must not crash the server.
    child.stdin.on('error', () => {});
    child.on('error', (e) => settle(reject, e));
    child.on('close', (code) => {
      if (code === 0) return settle(resolve, stdout);
      const lines = stderr.split('\n').map((s) => s.trim()).filter(Boolean);
      const msg = lines.length ? (lines[lines.length - 1] as string).slice(0, MAX_ERROR_CHARS) : `Script lỗi (exit ${code})`;
      settle(reject, new Error(msg));
    });
    timer = setTimeout(() => {
      killTree(child);
      // Drop the pipes so we never wait on a process that outlives the kill.
      child.stdout.destroy();
      child.stderr.destroy();
      settle(reject, new Error(`Script quá ${timeoutMs / 1000} giây, đã dừng`));
    }, timeoutMs);
    child.stdin.end(JSON.stringify(input));
  });
}

// Parses a script's stdout as JSON, or null when it is not JSON (the caller reports the wrong shape).
function parseJson(out: string): unknown {
  try { return JSON.parse(out); } catch { return null; }
}

export function scriptAdapter({ sprint, worklog, transition, context, timeoutMs = DEFAULT_TIMEOUT_MS }: ScriptConfig = {}): JiraAdapter {
  const adapter: JiraAdapter = {
    name: 'script',
    // With a context command the board saves the tracker context; without one the agent has no tracker access at all.
    agentAccess: () => (context ? { via: 'context-files' } : { via: 'none' }),
    async getSprint(): Promise<SprintData> {
      const out = await run(sprint, 'JIRA_SCRIPT_SPRINT', {}, timeoutMs);
      const data = parseJson(out) as { sprint?: SprintData['sprint']; issues?: unknown; related?: unknown } | null;
      if (!data || !Array.isArray(data.issues)) throw new Error('Script sprint trả về sai định dạng');
      const related = normaliseIssues(data.related);
      return { sprint: data.sprint || null, issues: normaliseIssues(data.issues), ...(related.length ? { related } : {}) };
    },
    async logWork(key: string, { minutes, started, comment, remainingMinutes, marker }: WorklogInput) {
      await run(worklog, 'JIRA_SCRIPT_WORKLOG', {
        key,
        minutes,
        started,
        comment: markedComment(comment, marker),
        remainingMinutes: remainingMinutes ?? null,
      }, timeoutMs);
      return undefined;
    },
    async transition(key: string, to: TransitionTarget) {
      await run(transition, 'JIRA_SCRIPT_TRANSITION', { key, to }, timeoutMs);
      return undefined;
    },
  };
  // Optional: only with JIRA_SCRIPT_CONTEXT. Without it the board does not fetch context (no error).
  if (context) {
    adapter.getIssueContext = async (key: string): Promise<IssueContext> => {
      const out = await run(context, 'JIRA_SCRIPT_CONTEXT', { key }, timeoutMs);
      const data = parseJson(out) as { description?: unknown; comments?: unknown; pages?: unknown } | null;
      if (data && typeof data === 'object' && !Array.isArray(data) && 'pages' in data) {
        throw new Error('Script context: "pages" đã chuyển sang DOCS_SCRIPT_PAGE (docs/08 mục 4)');
      }
      const descOk = typeof data?.description === 'string' || data?.description === null;
      if (!data || !descOk || !Array.isArray(data.comments)) throw new Error('Script context trả về sai định dạng');
      return { description: data.description as string | null, comments: data.comments as ContextComment[] };
    };
  }
  return adapter;
}
