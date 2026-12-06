import { execFile, execFileSync } from 'node:child_process';

export function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
}

// Async git for request paths: a hung git rejects after timeoutMs (readable message) instead of blocking the server.
export function gitAsync(cwd: string, args: string[], { timeoutMs = 30000 }: { timeoutMs?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err && err.killed) return reject(new Error(`git ${args[0]} quá ${Math.round(timeoutMs / 1000)} s — dừng`));
      if (err) return reject(new Error(`git ${args[0]} lỗi: ${String((err as { stderr?: string }).stderr || err.message).trim()}`));
      resolve(stdout.trim());
    });
    child.stdin?.end();
  });
}
