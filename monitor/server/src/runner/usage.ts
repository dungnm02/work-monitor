import { HARNESSES } from '../../../lib/harnesses/index.js';

// Each adapter matches its own limit text, so a run whose output merely mentions "429" is only a limit for the harness that says so.
export function usageLimit(text: string | null | undefined, harness = 'claude'): { resets: string | null } | null {
  const h = HARNESSES[harness];
  return h && h.usageLimit ? h.usageLimit(String(text || '')) : null;
}
