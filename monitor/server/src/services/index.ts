// Composition root: the only place that turns Config into service adapters (docs/11 sections 2 and 5).
// The core receives the ports from here; no other file imports a services/<port>/ adapter.
import type { Config, DocsConfig } from '../config.ts';
import { adapterFromConfig, type JiraAdapter } from '../jira/index.ts';
import type { AgentCliRegistry } from '../ports/agent-cli.ts';
import type { CodeHost } from '../ports/code-host.ts';
import type { DocSource } from '../ports/doc-source.ts';
import type { Editor } from '../ports/editor.ts';
import type { Vcs } from '../ports/vcs.ts';
import { createAgentClis } from './agent-cli/index.ts';
import { ghCodeHost } from './code-host/gh.ts';
import { noneCodeHost } from './code-host/none.ts';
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
  codeHost: CodeHost;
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

// The repo gh runs in is the runner repo; without it there is nothing for gh to read, so none is used.
function codeHostFromConfig(config: Config, vcs: Vcs): CodeHost {
  const repo = config.runner?.repo ?? null;
  const none = noneCodeHost(vcs, repo);
  return config.codeHost === 'none' || !repo ? none : ghCodeHost({ repo, fallback: none });
}

// An unknown harness name stops the board at startup (the one-line exit in main.ts), not on the first run.
function assertHarnesses(config: Config, agents: AgentCliRegistry): void {
  if (!config.runner) return;
  const valid = agents.names();
  const pairs: [string, string][] = [['RUNNER_HARNESS', config.runner.harness], ['RUNNER_REVIEW_HARNESS', config.runner.reviewHarness]];
  for (const [name, harness] of pairs) {
    if (!valid.includes(harness)) throw new Error(`${name} không hợp lệ: ${harness} (${valid.join(' | ')})`);
  }
}

export function createServices(config: Config, opts: { onDone?: () => void } = {}): Services {
  const agents = createAgentClis();
  assertHarnesses(config, agents);
  const vcs = gitCli();
  return {
    tracker: adapterFromConfig(config.jira, { ...opts, ...(config.jira.kind === 'agent' ? { agent: agents.get(config.jira.harness) } : {}) }),
    docs: docSourceFromConfig(config.docs),
    agents,
    vcs,
    codeHost: codeHostFromConfig(config, vcs),
    editor: createEditor(config.editor.kind, { command: config.editor.command, terminal: config.editor.terminal }),
  };
}
