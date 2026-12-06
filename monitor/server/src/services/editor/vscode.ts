// vscode: `code --new-window DIR` for a folder, `code --goto FILE[:LINE]` for a file with an optional line.
// UNVERIFIED: --new-window comes from the CLI docs, not tried on this machine.
import type { Editor, EditorOpenResult } from '../../ports/editor.ts';
import { editorEnv, editorSpec } from './common.ts';

export function vscodeEditor(): Editor {
  return {
    kind: 'vscode',
    open({ dir, file, line }, platform = process.platform): EditorOpenResult {
      const words = file ? ['code', '--goto', line ? `${file}:${line}` : file] : ['code', '--new-window', dir];
      return { spec: editorSpec(words, file ? [dir, file] : [dir], platform), env: editorEnv() };
    },
  };
}
