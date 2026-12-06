import type { AgentCli } from '../ports/agent-cli.ts';

// Each adapter matches its own limit text, so a run whose output merely mentions "429" is only a limit for the harness that says so.
export function usageLimit(text: string | null | undefined, cli: AgentCli | null | undefined): { resets: string | null } | null {
  return cli?.parse.usageLimit ? cli.parse.usageLimit(String(text || '')) : null;
}
