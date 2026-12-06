// Runner actions: what each board button runs, which card it suggests, and what a review reads.
export const KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;

// One board action: the whitelisted skill it runs and the inputs and outputs its prompt names.
export interface Action {
  skill: string;
  label: string;
  input?: string;
  docs?: boolean;
  inputs?: string[];
  fallback?: string;
  verify?: boolean;
  review?: boolean;
  diff?: boolean;
}

export const ACTIONS: Record<string, Action> = {
  analyze: { skill: 'requirement-analyzer', input: 'mode=analyze', label: 'Phân tích', docs: true, inputs: ['context/'], fallback: 'the Jira / Confluence tools (MCP)' },
  options: { skill: 'solution-designer', input: 'mode=options', label: 'Phương án', docs: true, inputs: ['analysis.md'], fallback: 'context/' },
  design: { skill: 'solution-designer', input: 'mode=write', label: 'Design', docs: true, inputs: ['analysis.md'], fallback: 'context/' },
  plan: { skill: 'plan-writer', input: 'mode=write', label: 'Plan', docs: true, inputs: ['design.md', 'analysis.md'], fallback: 'context/' },
  implement: { skill: 'code-implementer', input: 'mode=implement', label: 'Code', verify: true, inputs: ['PLAN.md'], fallback: 'design.md' },
  'test-checklist': { skill: 'test-assistant', input: 'mode=checklist', label: 'Checklist test' },
  // Input and diff depend on what is reviewed: see reviewRun().
  review: { skill: 'reviewer', label: 'Review', review: true, docs: true },
};

const REVIEW_TARGETS: string[] = ['design', 'plan', 'code'];
// Primary inputs and fallback per review target (docs/09-context-and-versioning.md §2.3).
const REVIEW_INPUTS: Partial<Record<string, { inputs: string[]; fallback?: string }>> = {
  design: { inputs: ['design.md', 'analysis.md'], fallback: 'context/ (only to check the original AC)' },
  plan: { inputs: ['PLAN.md', 'design.md'] },
  code: { inputs: ['diff.patch', 'PLAN.md'] },
};

export interface ReviewRun {
  input: string;
  diff: boolean;
  inputs?: string[];
  fallback?: string;
}

// The review input names its mode and target; the diff is read only for code (design and plan are documents).
export function reviewRun(target: string | null | undefined, mode: string): ReviewRun {
  if (!target || !REVIEW_TARGETS.includes(target)) throw new Error(`Đối tượng review không hợp lệ: ${target}`);
  return { input: `mode=${mode} target=${target}`, diff: target === 'code', ...REVIEW_INPUTS[target] };
}

export interface Findings {
  blocker?: number;
  major?: number;
  minor?: number;
}

// The card fields the suggestions read. The board's Card carries findings as loose JSON, so it stays unknown here.
export interface SuggestCard {
  type?: string | null;
  column?: string;
  step?: string | null;
  skill?: string | null;
  size?: string | null;
  target?: string | null;
  phase?: string | null;
  findings?: unknown;
}

// Nits do not count; missing / malformed counts -> not clean.
const cleanReview = (f: Findings | null | undefined): boolean => !!f && (['blocker', 'major', 'minor'] as const).every((k) => f[k] === 0);
// Design and plan: only Blocker/Major block; Minor/Nit go on.
const noBlockers = (f: Findings | null | undefined): boolean => !!f && f.blocker === 0 && f.major === 0;

interface ReviewRule {
  clean: (f: Findings | null | undefined) => boolean;
  next: string;
  fix: string;
}
// Reviewer verdict per target: the next step when clean, else the action that fixes the findings.
const AFTER_REVIEW: Partial<Record<string, ReviewRule>> = {
  design: { clean: noBlockers, next: 'plan', fix: 'design' },
  plan: { clean: noBlockers, next: 'implement', fix: 'plan' },
  code: { clean: cleanReview, next: 'test-checklist', fix: 'implement' },
};

export function suggestAction(card: SuggestCard): string | null {
  // A review card only reviews; R1 and R3 are the reviewer's verdict steps, where the human decides.
  if (card.type === 'review') return card.skill === 'reviewer' && ['R1', 'R3'].includes(card.step ?? '') ? null : 'review';
  if (card.column === 'todo') return 'analyze';
  // Fast lane: an all-S analysis goes straight to the plan.
  if (card.step === 'P2') return card.size === 'S' ? 'plan' : 'options';
  if (card.step === 'P3') return 'design';
  if (card.step === 'P9' || card.step === 'P10') return 'test-checklist';
  if (!['P4', 'P7', 'P8'].includes(card.step ?? '')) return null;
  // A writer skill just finished its output: review it.
  if (card.skill !== 'reviewer') return 'review';
  const rule = card.target && AFTER_REVIEW[card.target];
  if (!rule) return null;
  return rule.clean(card.findings as Findings | undefined) ? rule.next : rule.fix;
}

const WRITER_TARGET: Partial<Record<string, string>> = { 'solution-designer': 'design', 'plan-writer': 'plan', 'code-implementer': 'code' };
// What a Review run reviews: the reviewer's own target, else the skill that wrote the output, else the phase.
export function reviewTarget(card: SuggestCard): string {
  if (card.skill === 'reviewer' && card.target && REVIEW_TARGETS.includes(card.target)) return card.target;
  const writer = card.skill && WRITER_TARGET[card.skill];
  if (writer) return writer;
  return card.phase === 'design' ? 'design' : 'code';
}
