// Editor port. Adapters: vscode, nvim, command (docs/11-external-services.md 4.6).
import type { SpawnSpec } from './agent-cli.ts';

export interface Editor {
  readonly kind: 'vscode' | 'nvim' | 'command';
  open(target: { dir: string; file?: string; line?: number }): SpawnSpec;
}
