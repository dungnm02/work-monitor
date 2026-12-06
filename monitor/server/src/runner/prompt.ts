// Prompt text for one headless run: the task facts, the inputs to read, and the skill to follow.
import path from 'node:path';
import type { AgentTrackerAccess } from '../ports/issue-tracker.ts';
import type { Action } from './actions.ts';

// Tracker lines for doc-reading actions; the wording follows how this run may reach the tracker (docs/11 4.3).
function trackerLines(action: Action, access: AgentTrackerAccess | undefined, key: string): string {
  if (!action.docs || !access) return '';
  if (access.via === 'context-files') return `The task's tracker context is in .agent-work/${key}/context/. No tracker tools are available in this run.`;
  if (access.via === 'tools') {
    const site = access.site ? ` Tracker site: ${access.site}.` : '';
    return `If .agent-work/${key}/context/ is missing or does not answer something, use the tracker tools granted to this run.${site} Issue: ${key}.`;
  }
  return 'No tracker tools are available in this run. Write anything missing as an open question.';
}

const HEADLESS = 'You are running headless: no human can answer questions during this run. Record open questions in your output files instead.';

export interface PromptOptions {
  skillText: string;
  skillDir: string;
  inlineSkill?: boolean;
  action: Action;
  key: string;
  title?: string | null;
  note?: string | null;
  base?: string;
  trackerAccess?: AgentTrackerAccess;
  contextAt?: string | null;
  resume?: boolean;
  resumeKey?: boolean;
  versions?: string[];
  deltas?: string[];
}

// A resumed session already holds the skill text: send only the new input. An adapter without
// sessionNotFound (OpenCode silently creates a missing session) also gets the task key and the
// one-line skill pointer again, so the resumed run still knows its task; never the skill text.
// `versions` (`file@sha`) and `deltas` (re-review / changed-input lines) come from the task history repo.
export function buildPrompt({ skillText, skillDir, inlineSkill, action, key, title, note, base, trackerAccess, contextAt, resume, resumeKey, versions = [], deltas = [] }: PromptOptions): string {
  // A resumed writer must refresh its based-on line too, so the versions go on both prompts.
  const current = versions.length ? [
    `Current versions: ${versions.join(', ')}`,
    `Write <!-- based-on: ${versions.join(', ')} --> as the first line of every doc you write.`,
  ] : [];
  if (resume) {
    return [
      HEADLESS,
      resumeKey ? `Task key: ${key}` : '',
      ...current,
      note ? `Note from the human:\n${note}` : '',
      ...deltas,
      resumeKey ? `Follow the skill instructions in ${path.join(skillDir, 'SKILL.md')}. Read it first.` : '',
    ].filter((l) => l !== '').join('\n');
  }
  const primary = action.inputs && action.inputs.length ? [
    `Primary inputs: ${action.inputs.join(', ')} (in .agent-work/${key}/).`,
    action.fallback
      ? `Fallback: ${action.fallback}; open it only when a primary input is missing or does not answer something.`
      : 'No fallback: the primary inputs are enough.',
  ] : [];
  return [
    HEADLESS,
    `Task key: ${key}`,
    `Task title: ${title || '(unknown)'}`,
    `Skill input: ${key} ${action.input}`,
    ...primary,
    ...current,
    trackerLines(action, trackerAccess, key),
    trackerAccess?.via === 'context-files' && contextAt ? `Jira description, comments, sub-task descriptions/comments and linked Confluence pages (fetched ${contextAt}) are in .agent-work/${key}/context/. Read them there.` : '',
    action.diff ? `The diff to review is in .agent-work/${key}/diff.patch (against ${base}). Read it instead of running git.` : '',
    note ? `Note from the human:\n${note}` : '',
    ...deltas,
    // inlineSkill: the adapter cannot read outside the worktree, so the prompt carries the skill text itself.
    inlineSkill
      ? `Files bundled with the skill are in: ${skillDir}\n\n=== SKILL INSTRUCTIONS ===\n${skillText}`
      : `Follow the skill instructions in ${path.join(skillDir, 'SKILL.md')}. Read it first.`,
  ].filter((l) => l !== '').join('\n');
}
