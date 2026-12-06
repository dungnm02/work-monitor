// Editor adapters as one family; services/index.ts only sees Editor (docs/11 4.6).
import type { Editor, EditorKind } from '../../ports/editor.ts';
import { commandEditor } from './command.ts';
import { nvimEditor } from './nvim.ts';
import { vscodeEditor } from './vscode.ts';

export function createEditor(kind: EditorKind, opts: { command: string; terminal: string | null }): Editor {
  switch (kind) {
    case 'vscode':
      return vscodeEditor();
    case 'nvim':
      return nvimEditor(opts.terminal);
    case 'command':
      return commandEditor(opts.command);
  }
}
