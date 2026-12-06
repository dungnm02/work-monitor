// Composition root: the only place that turns Config into service adapters (docs/11 sections 2 and 5).
// The core receives the ports from here; no other file imports a services/<port>/ adapter.
import type { Config, DocsConfig } from '../config.ts';
import { adapterFromConfig, type JiraAdapter } from '../jira/index.ts';
import type { DocSource } from '../ports/doc-source.ts';
import { confluenceRestAdapter } from './doc-source/confluence-rest.ts';
import { noneDocSource } from './doc-source/none.ts';
import { scriptDocSource } from './doc-source/script.ts';

export interface Services {
  tracker: JiraAdapter;
  docs: DocSource;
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
  return {
    tracker: adapterFromConfig(config.jira, opts),
    docs: docSourceFromConfig(config.docs),
  };
}
