// Which description fields a run action must check before it starts (docs/13 §3).
// Pure: the board already computed card.missing for the due sub-tasks; this only picks the action's sub-task.
import type { Card, Missing, MissingItem } from '../../../shared/src/state.ts';

const FIELD_LABEL: Record<string, string> = {
  what: 'What',
  why: 'Why',
  analyze: 'Analyze',
  ba: 'BA',
  ui: 'UI',
  design: 'Design',
  pr: 'PR',
};

const fieldsOf = (items: MissingItem[]): string => [...new Set(items.map((i) => FIELD_LABEL[i.field] ?? i.field))].join(', ');

// Plan reads the Design sub-task: the design link sits where the design is written, and Plan is checked first (docs/13 §3).
// A self code review checks the Implement sub-task, whose PR is required before review.
const CHECK_PHASE: Record<string, string> = { analyze: 'analyze', plan: 'design' };

export interface RunAction {
  id: string;
  label: string;
  target?: string | null;
  mode?: string;
}

export interface DescriptionCheck {
  warnings: string[];
  blocks: string[];
}

const phaseOf = (action: RunAction): string | null => {
  if (action.id === 'review') return action.mode === 'self' && action.target === 'code' ? 'implement' : null;
  return CHECK_PHASE[action.id] ?? null;
};

const entryOf = (card: Card, phaseId: string): Missing | undefined => {
  const phase = (card.phases || []).find((p) => p.id === phaseId);
  return phase ? (card.missing || []).find((m) => m.issue === phase.key) : undefined;
};

export function descriptionCheck(card: Card, action: RunAction): DescriptionCheck {
  const warnings: string[] = [];
  const blocks: string[] = [];
  const check = (entry: Missing | undefined): void => {
    if (!entry || !entry.items.length) return;
    const warns = entry.items.filter((i) => i.level === 'warn');
    if (warns.length) warnings.push(`⚠ ${card.key} ${action.label}: thiếu ${fieldsOf(warns)}`);
    for (const item of entry.items) {
      if (item.level === 'block') blocks.push(`${item.reason} — điền vào ${entry.issue} trên Jira`);
    }
  };
  if (card.type === 'review') {
    // A review card has one sub-task (itself): every block item stops the run, warn items only log.
    for (const entry of card.missing || []) check(entry);
    return { warnings, blocks };
  }
  const phaseId = phaseOf(action);
  if (phaseId) check(entryOf(card, phaseId));
  return { warnings, blocks };
}
