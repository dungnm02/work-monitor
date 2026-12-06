// RUNNER_EDITOR comes from .env only, never from a request. The folder is one argument, no shell on POSIX.
// shortcut: words split on spaces (no quoted args); add a parser if an editor path contains spaces
export function editorCommand(editor: string | undefined, dir: string, platform: NodeJS.Platform = process.platform): { cmd: string; args: string[]; verbatim?: boolean } {
  const words = String(editor || 'code').trim().split(/\s+/);
  if (platform === 'win32') {
    // Editors are often .cmd shims (code.cmd) that need cmd.exe; refuse characters cmd.exe would expand inside quotes.
    if (/["%]/.test(dir)) throw new Error(`Đường dẫn worktree không mở được bằng cmd.exe: ${dir}`);
    const line = [...words, dir].map((a) => (/[\s()&^|<>]/.test(a) ? `"${a}"` : a)).join(' ');
    return { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { cmd: words[0] ?? '', args: [...words.slice(1), dir] };
}

// VS Code hands the caller's env to the new window: git/editor vars from the shell that started the board
// (GIT_DIR, GIT_ASKPASS, VSCODE_GIT_IPC_HANDLE, ...) break its Git extension, so the editor gets the env File Explorer would give it.
export const editorEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(GIT_|VSCODE_|ELECTRON_)/i.test(k)));
