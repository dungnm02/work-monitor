// progress.jsonl: one JSON line per numbered skill step, appended by the agent while it runs (docs/10 §5.4).
export interface ProgressStep {
  step: number;
  of: number;
  label: string;
  at: string; // the first time the runner saw this step
  [field: string]: unknown;
}

const MAX_LABEL = 80;
const positiveInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0;

// Parse the whole file: a bad or partial line is skipped, the newest line per step wins, steps are ordered.
// `seen` carries the first-seen time across re-reads, so a step keeps the time the runner first saw it.
export function parseProgress(text: string, seen: Map<number, string>, at: string): ProgressStep[] {
  const byStep = new Map<number, ProgressStep>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let row: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      row = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    const { step, of, label } = row;
    if (!positiveInt(step) || !positiveInt(of) || step > of || typeof label !== 'string') continue;
    const firstSeen = seen.get(step) ?? at;
    seen.set(step, firstSeen);
    byStep.set(step, { step, of, label: label.trim().slice(0, MAX_LABEL), at: firstSeen });
  }
  return [...byStep.values()].sort((a, b) => a.step - b.step);
}
