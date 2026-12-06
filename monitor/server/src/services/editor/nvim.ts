// nvim needs a terminal: EDITOR_TERMINAL words + `nvim DIR` (file: `nvim +LINE FILE`).
// Windows defaults to `wt.exe -d DIR`; other platforms require EDITOR_TERMINAL.
// UNVERIFIED: this launch path was not tried on this machine (docs/11 section 9).
import type { Editor, EditorOpenResult } from '../../ports/editor.ts';
import { ServiceError } from '../../ports/errors.ts';
import { editorEnv } from './common.ts';

export function nvimEditor(terminal: string | null): Editor {
  return {
    kind: 'nvim',
    open({ dir, file, line }, platform = process.platform): EditorOpenResult {
      const configured = String(terminal || '').trim();
      // shortcut: words split on spaces (no quoted args); add a parser if a terminal path contains spaces
      const term = configured
        ? configured.split(/\s+/)
        : platform === 'win32'
          ? ['wt.exe', '-d', dir]
          : null;
      if (!term) throw new ServiceError('editor', 'unsupported', `nvim cần EDITOR_TERMINAL trên ${platform}`);
      const target = file ? [...(line ? [`+${line}`] : []), file] : [dir];
      const words = [...term, 'nvim', ...target];
      return { spec: { cmd: words[0] ?? '', args: words.slice(1) }, env: editorEnv() };
    },
  };
}
