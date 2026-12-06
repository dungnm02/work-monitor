// Editor port. Adapters: vscode, nvim, command (docs/11-external-services.md 4.6).
import type { SpawnSpec } from './agent-cli.ts';

// A runtime list, not only a type: config.ts validates EDITOR_KIND without repeating a service name.
export const EDITOR_KINDS = ['vscode', 'nvim', 'command'] as const;
export type EditorKind = (typeof EDITOR_KINDS)[number];

// The core spawns `spec` detached with `env` instead of the board's own environment.
export interface EditorOpenResult {
  spec: SpawnSpec;
  env: NodeJS.ProcessEnv;
}

export interface Editor {
  readonly kind: EditorKind;
  // platform is for the command tests; the core calls open() with the default.
  open(target: { dir: string; file?: string; line?: number }, platform?: NodeJS.Platform): EditorOpenResult;
}
