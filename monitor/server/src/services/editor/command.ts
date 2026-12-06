// command: a free EDITOR_COMMAND (today's RUNNER_EDITOR) opens a folder only.
import type { Editor, EditorOpenResult } from '../../ports/editor.ts';
import { ServiceError } from '../../ports/errors.ts';
import { editorEnv, editorSpec } from './common.ts';

export function commandEditor(command: string): Editor {
  return {
    kind: 'command',
    open({ dir, file }, platform = process.platform): EditorOpenResult {
      if (file) throw new ServiceError('editor', 'unsupported', 'Lệnh editor tự do không mở được file:dòng');
      // shortcut: words split on spaces (no quoted args); add a parser if an editor path contains spaces
      const words = String(command || 'code').trim().split(/\s+/);
      return { spec: editorSpec([...words, dir], [dir], platform), env: editorEnv() };
    },
  };
}
