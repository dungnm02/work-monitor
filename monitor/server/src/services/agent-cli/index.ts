// Agent CLI adapters: the only server file that imports lib/harnesses/ (docs/11-external-services.md section 7).
// Each AgentCli wraps one lib adapter; the core only ever sees the neutral port.
import { HARNESSES, QUERY } from '../../../../lib/harnesses/index.js';
import { childEnv } from '../../../../lib/harnesses/shared.js';
import type { AdapterRun, HarnessAdapter } from '../../../../lib/harnesses/shared.js';
import type { AgentCli, AgentCliRegistry, AgentRunRequest, SpawnSpec } from '../../ports/agent-cli.ts';
import { ServiceError } from '../../ports/errors.ts';

type SessionsCapability = AgentCli['capabilities']['sessions'];

function sessionsOf(h: HarnessAdapter): SessionsCapability {
  if (h.sessions === true) return 'runner-id';
  if (h.sessions === 'harness') return 'harness-id';
  return 'none';
}

// The lib adapter's neutral `run` shape, built from the port request.
function adapterRun(h: HarnessAdapter, req: AgentRunRequest): AdapterRun {
  return {
    query: QUERY,
    model: req.model,
    agent: req.profile,
    session: req.purpose === 'tracker-sync' ? null : h.sessions ? req.session : null,
    grants: req.grants,
    nativeTools: req.nativeTools,
    ...(req.cwd.isRepo ? {} : { repo: false }),
    ...(req.purpose === 'tracker-sync' ? { sync: true } : {}),
    ...(req.options?.opencodeAuto ? { opencodeAuto: true } : {}),
  };
}

function toAgentCli(h: HarnessAdapter): AgentCli {
  const parse: AgentCli['parse'] = {};
  if (h.sessionId) parse.sessionId = h.sessionId;
  if (h.sessionNotFound) parse.sessionNotFound = h.sessionNotFound;
  if (h.usageLimit) parse.usageLimit = h.usageLimit;
  if (h.usage) parse.usage = h.usage;
  if (h.logLine) parse.logLine = h.logLine;
  const cli: AgentCli = {
    name: h.name,
    capabilities: {
      enforcesGrants: !!h.permissions?.scoped,
      mcp: h.capabilities.mcp,
      sessions: sessionsOf(h),
      readsOutsideCwd: !h.inlineSkill,
    },
    command: (req, platform): SpawnSpec | { unsupported: string } => h.command(adapterRun(h, req), platform),
    childEnv,
    parse,
  };
  if (h.hook) cli.hook = h.hook;
  return cli;
}

export function createAgentClis(): AgentCliRegistry {
  const clis = new Map(Object.values(HARNESSES).map((h) => [h.name, toAgentCli(h)]));
  return {
    names: () => [...clis.keys()],
    get(name) {
      const cli = clis.get(name);
      if (!cli) throw new ServiceError('agent-cli', 'not-found', `Harness không hỗ trợ: ${name}`);
      return cli;
    },
  };
}
