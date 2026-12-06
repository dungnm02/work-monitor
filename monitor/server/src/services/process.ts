// Shared process helper for service adapters: one spawn, one settlement, and the whole process tree dies on timeout.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import type { SpawnSpec } from '../ports/agent-cli.ts';

export interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

// Windows: cmd.exe shims spawn children, so taskkill /T is the only reliable kill.
// POSIX: the child leads its own process group (detached), so a negative pid kills the group too.
// Same approach as jira/script.ts.
function killTree(child: ChildProcess): void {
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else {
    try { process.kill(-(child.pid as number), 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

// Runs one command, writes `input` to stdin and collects stdout/stderr. Resolves for any exit, including a timeout;
// only a spawn failure rejects. Settles once: spawn 'error', 'close' and the timeout can race each other.
export function runProcess(
  spec: SpawnSpec,
  opts: { cwd?: string; input?: string; timeoutMs: number; env?: NodeJS.ProcessEnv; shell?: boolean },
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const env = opts.env ?? (spec.env ? { ...process.env, ...spec.env } : process.env);
    const child = spawn(spec.cmd, spec.args, {
      cwd: opts.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: !!opts.shell,
      detached: process.platform !== 'win32',
      windowsVerbatimArguments: !!spec.verbatim,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    // Always consume both streams so a chatty process cannot block on a full pipe.
    child.stdout.on('data', (d: Buffer) => { stdout += d; });
    child.stderr.on('data', (d: Buffer) => { stderr += d; });
    // The process may exit before reading stdin: EPIPE must not crash the server.
    child.stdin.on('error', () => {});
    child.on('error', (e) => settle(() => reject(e)));
    child.on('close', (code) => settle(() => resolve({ code, stdout, stderr, timedOut: false })));
    timer = setTimeout(() => {
      killTree(child);
      // Drop the pipes so we never wait on a process that outlives the kill.
      child.stdout.destroy();
      child.stderr.destroy();
      settle(() => resolve({ code: null, stdout, stderr, timedOut: true }));
    }, opts.timeoutMs);
    child.stdin.end(opts.input ?? '');
  });
}
