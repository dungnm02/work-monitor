// Shared by the editor adapters: the child env and the cmd.exe spawn spec.
import type { SpawnSpec } from '../../ports/agent-cli.ts';
import { ServiceError } from '../../ports/errors.ts';

// An editor hands the caller's env to its new window: git vars from the shell that started the board
// (GIT_DIR, GIT_ASKPASS, VSCODE_GIT_IPC_HANDLE, ...) break its Git integration, so it gets the env File Explorer would give it.
export const editorEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([k]) => !/^(GIT_|VSCODE_|ELECTRON_)/i.test(k)));

const NEEDS_QUOTES = /[\s()&^|<>]/;

// Editors on Windows are often .cmd shims (code.cmd) that need cmd.exe. cmd.exe expands %VAR% inside quotes,
// so a path with " or % cannot be passed at all.
export function editorSpec(words: string[], paths: string[], platform: NodeJS.Platform): SpawnSpec {
  if (platform === 'win32') {
    for (const p of paths) {
      if (/["%]/.test(p)) throw new ServiceError('editor', 'unsupported', `Đường dẫn không mở được bằng cmd.exe: ${p}`);
    }
    const line = words.map((a) => (NEEDS_QUOTES.test(a) ? `"${a}"` : a)).join(' ');
    return { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { cmd: words[0] ?? '', args: words.slice(1) };
}
