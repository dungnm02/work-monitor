// Prompt text for one headless run: the task facts, the inputs to read, and the skill to follow.
import path from 'node:path';
import type { PullRequestComment } from '../ports/code-host.ts';
import type { AgentTrackerAccess } from '../ports/issue-tracker.ts';
import { SUGGESTED_COMMENTS_FILE, WRONG_FINDINGS_FILE } from '../board/review-comments.ts';
import type { Action } from './actions.ts';
import { TOUR_FILE } from '../board/tour.ts';

// Tracker lines for doc-reading actions; the wording follows how this run may reach the tracker (docs/11 4.3).
function trackerLines(action: Action, access: AgentTrackerAccess | undefined, key: string, hasContext: boolean): string {
  if (!action.docs || !access) return '';
  if (access.via === 'context-files') {
    return hasContext
      ? `The task's tracker context is in .agent-work/${key}/context/. No tracker tools are available in this run.`
      : `The task's Jira context is not in .agent-work/${key}/context/ for this run. No tracker tools are available in this run. Write anything missing as an open question.`;
  }
  if (access.via === 'tools') {
    const site = access.site ? ` Tracker site: ${access.site}.` : '';
    return `If .agent-work/${key}/context/ is missing or does not answer something, use the tracker tools granted to this run.${site} Issue: ${key}.`;
  }
  return 'No tracker tools are available in this run. Write anything missing as an open question.';
}

const HEADLESS = 'You are running headless: no human can answer questions during this run. Record open questions in your output files instead.';

// Written by the human in the doc viewer (docs/14 §7 B); only added when decisions.json exists in the work dir.
const decisionsLine = (key: string): string =>
  `The human answered open questions from earlier docs in .agent-work/${key}/decisions.json (keep = keep the assumption, change = use the note instead, ask-ba = still open, ask BA). Follow them.`;

// Written by the agent while it runs, read by the runner, never the skill's final status (docs/10 §5.4).
const progressLine = (key: string): string =>
  `Progress (Work Monitor): when you start each numbered step of your skill mode, append one JSON line {"step":<n>,"of":<total steps of this mode>,"label":"<what you are doing, max 60 chars, in Vietnamese>"} to .agent-work/${key}/progress.jsonl. Never edit earlier lines. Skip it when the mode has no numbered steps.`;

// The PR tour the reader studies before the diff (docs/13 §5.4 A); the board parses the file in board/tour.ts.
const tourLine = (key: string): string => `PR tour: also write .agent-work/${key}/${TOUR_FILE} (JSON only) as {"purpose":"<what the PR should do according to the Jira task, and what the code really does; flag code that does more or other than asked>","groups":[{"id":"g1","title":"<short title>","order":1,"why":"<before / after / why>","mermaid":"<optional diagram of a complex flow>","hunks":[{"file":"src/a.ts","newStart":10,"label":"red|yellow|green","reason":"<why this label>"}]}]}. Order the groups for reading: types/data, then logic, then UI, then tests. Label red = the reader must read it (state, async/race, security, API contract, error handling, performance, business logic); yellow = skim; green = trivial (rename, format, import, generated file, lockfile). Every hunk of diff.patch belongs to exactly one group. newStart is the new-file line from the hunk's @@ header.`;

// What a peer code review reads besides the diff (docs/13 §5.1 step 4). null = not a peer review.
export interface PeerPrompt {
  pr?: { number: number; url: string; title: string; headSha: string | null } | null;
  branch?: string | null;
  what?: string | null;
  why?: string | null;
  implementKey?: string | null;
  implementContext?: boolean; // the review card's context/jira.md carries Related sections of the implement tree
  comments?: boolean; // pr-comments.md was written
  designPage: boolean; // context/design-page.md was written (docs/13 §5.2)
  // Re-review (docs/13 §5.1a): the diff starts at this short sha, and previous-findings.md may be there.
  reReview?: { from: string; findings: boolean } | null;
  // Why this re-review still reads the full PR diff (force-push, or a forced same-head run).
  fullDiffReason?: string | null;
  // wrong-findings.json was there when the run started: the human marked findings wrong (docs/13 §9).
  wrongFindings?: boolean;
}

export interface ImplementTask {
  key: string;
  what?: string | null;
  why?: string | null;
  analyze?: string | null;
}

const oneLine = (text: string | null | undefined): string => String(text ?? '').replace(/\s+/g, ' ').trim();

// One block per comment on the PR (docs/13 §5.1 step 4): author, kind, path:line, body.
export function formatPrComments(comments: PullRequestComment[]): string {
  if (!comments.length) return '# Existing PR comments\n\nNo comments yet.\n';
  const blocks = comments.map((c, i) => {
    const where = c.kind === 'inline' && c.path ? `${c.path}${c.line != null ? `:${c.line}` : ''}` : c.kind;
    return `## ${i + 1}. @${c.author} · ${where}${c.createdAt ? ` · ${c.createdAt}` : ''}\n\n${c.body.trim()}\n`;
  });
  return `# Existing PR comments (do not repeat them)\n\n${blocks.join('\n')}`;
}

// The machine-readable findings the board turns into PR comments (docs/13 §5.1b). The JSON shape is parsed in board/review-comments.ts.
const suggestedLine = (key: string): string =>
  `Also write .agent-work/${key}/${SUGGESTED_COMMENTS_FILE} as one JSON object: {"event":"COMMENT" or "REQUEST_CHANGES","summary":"<summary>","comments":[{"id":"c1","path":"<path relative to the repo root>","line":<line number in the file at the PR head>,"severity":"Blocker" or "Major" or "Minor" or "Nit","body":"<comment>","suggestion":"<optional replacement code>"}]}. Write all text in English. Use REQUEST_CHANGES only when a Blocker or Major comment exists. Never use APPROVE.`;

// What/Why/Analyze of the linked implement task's Analyze sub-task (docs/13 §5.1 step 4).
export function formatImplementTask(task: ImplementTask): string {
  const section = (title: string, text: string | null | undefined): string => `## ${title}\n\n${text?.trim() || '_(empty)_'}\n`;
  const sections = [
    section('What needs to be done', task.what),
    section('Why it must be done', task.why),
    section('Analyze', task.analyze),
  ].join('\n');
  return `# Implement task ${task.key}\n\n${sections}`;
}

// The Confluence page a design review reads (docs/13 §5.2 step 2): title, source link, then the page text.
export function formatDesignPage(page: { url: string; title: string | null; markdown: string }): string {
  return `# ${oneLine(page.title || page.url)}\n\nSource: ${page.url}\n\n${page.markdown.trimEnd()}\n`;
}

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
  peer?: PeerPrompt | null;
  decided?: boolean; // decisions.json exists in the work dir
}

// A resumed session already holds the skill text: send only the new input. An adapter without
// sessionNotFound (OpenCode silently creates a missing session) also gets the task key and the
// one-line skill pointer again, so the resumed run still knows its task; never the skill text.
// `versions` (`file@sha`) and `deltas` (re-review / changed-input lines) come from the task history repo.
export function buildPrompt({ skillText, skillDir, inlineSkill, action, key, title, note, base, trackerAccess, contextAt, resume, resumeKey, versions = [], deltas = [], peer = null, decided = false }: PromptOptions): string {
  // A resumed writer must refresh its based-on line too, so the versions go on both prompts.
  const current = versions.length ? [
    `Current versions: ${versions.join(', ')}`,
    `Write <!-- based-on: ${versions.join(', ')} --> as the first line of every doc you write.`,
  ] : [];
  const decisions = decided ? [decisionsLine(key)] : [];
  if (resume) {
    return [
      HEADLESS,
      progressLine(key),
      resumeKey ? `Task key: ${key}` : '',
      ...current,
      ...decisions,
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
  const peerLines = peer ? [
    peer.pr
      ? `Pull request #${peer.pr.number} "${oneLine(peer.pr.title)}" (${peer.pr.url}) at head ${peer.pr.headSha}: this run's worktree is that commit, read only.`
      : peer.branch
        ? `Pull request branch: ${peer.branch} (CODE_HOST=none: diff.patch holds the fallback diff).`
        : '',
    peer.what ? `Review sub-task What: ${oneLine(peer.what)}` : '',
    peer.why ? `Review sub-task Why: ${oneLine(peer.why)}` : '',
    peer.comments ? `Existing comments on the PR are in .agent-work/${key}/pr-comments.md. Do not repeat them; cite "as @x noted" and say whether each was addressed.` : '',
    peer.designPage ? `The design page under review is in .agent-work/${key}/context/design-page.md (fetched from Confluence). Review that page; do not open code.` : '',
    peer.implementKey ? `The linked implement task ${peer.implementKey} is summarized in .agent-work/${key}/implement-task.md (its Analyze sub-task's What/Why/Analyze).${peer.implementContext ? ` Its full description, comments, sub-tasks and linked pages are in .agent-work/${key}/context/ under the Related sections.` : ''}` : '',
    peer.reReview
      ? peer.reReview.findings
        ? `Re-review: only changes since ${peer.reReview.from}; previous findings in .agent-work/${key}/previous-findings.md. Mark each old finding Resolved / Still open before new findings.`
        : `Re-review: only changes since ${peer.reReview.from}.`
      : '',
    peer.fullDiffReason ? `Full PR diff: ${peer.fullDiffReason}` : '',
    peer.pr ? suggestedLine(key) : '',
    peer.wrongFindings ? `Findings the human marked wrong (with reasons) are in .agent-work/${key}/${WRONG_FINDINGS_FILE}: do not raise them again.` : '',
    peer.pr ? tourLine(key) : '',
  ].filter((l) => l !== '') : [];
  return [
    HEADLESS,
    progressLine(key),
    `Task key: ${key}`,
    `Task title: ${title || '(unknown)'}`,
    `Skill input: ${key} ${action.input}`,
    ...primary,
    ...current,
    ...decisions,
    trackerLines(action, trackerAccess, key, !!contextAt),
    trackerAccess?.via === 'context-files' && contextAt ? `Jira description, comments, sub-task descriptions/comments and linked Confluence pages (fetched ${contextAt}) are in .agent-work/${key}/context/. Read them there.` : '',
    action.diff ? `The diff to review is in .agent-work/${key}/diff.patch (against ${base}). Read it instead of running git.` : '',
    ...peerLines,
    note ? `Note from the human:\n${note}` : '',
    ...deltas,
    // inlineSkill: the adapter cannot read outside the worktree, so the prompt carries the skill text itself.
    inlineSkill
      ? `Files bundled with the skill are in: ${skillDir}\n\n=== SKILL INSTRUCTIONS ===\n${skillText}`
      : `Follow the skill instructions in ${path.join(skillDir, 'SKILL.md')}. Read it first.`,
  ].filter((l) => l !== '').join('\n');
}
