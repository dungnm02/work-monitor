// Composition root: the only place that turns Config into service adapters (docs/11 sections 2 and 5).
// The core receives the ports from here; no other file imports a services/<port>/ adapter.
import type { Config, DocsConfig } from '../config.ts';
import { adapterFromConfig, type JiraAdapter } from '../jira/index.ts';
import type { AgentCliRegistry } from '../ports/agent-cli.ts';
import type { DocSource } from '../ports/doc-source.ts';
import type { Editor } from '../ports/editor.ts';
import type { Vcs } from '../ports/vcs.ts';
import { createAgentClis } from './agent-cli/index.ts';
import { confluenceRestAdapter } from './doc-source/confluence-rest.ts';
import { noneDocSource } from './doc-source/none.ts';
import { scriptDocSource } from './doc-source/script.ts';
import { createEditor } from './editor/index.ts';
import { gitCli } from './vcs/git-cli.ts';

export interface Services {
  tracker: JiraAdapter;
  docs: DocSource;
  agents: AgentCliRegistry;
  vcs: Vcs;
  editor: Editor;
}

function docSourceFromConfig(cfg: DocsConfig): DocSource {
  switch (cfg.kind) {
    case 'confluence-rest':
      return confluenceRestAdapter({ base: cfg.base, email: cfg.email, token: cfg.token });
    case 'script':
      return scriptDocSource({ page: cfg.page, timeoutMs: cfg.timeoutMs });
    case 'none':
      return noneDocSource();
  }
}

export function createServices(config: Config, opts: { onDone?: () => void } = {}): Services {
  const agents = createAgentClis();
  return {
    tracker: adapterFromConfig(config.jira, { ...opts, ...(config.jira.kind === 'agent' ? { agent: agents.get(config.jira.harness) } : {}) }),
    docs: docSourceFromConfig(config.docs),
    agents,
    vcs: gitCli(),
    editor: createEditor(config.editor.kind, { command: config.editor.command, terminal: config.editor.terminal }),
  };
}
