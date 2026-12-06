// Task history repo around each run: manual edits committed, runs numbered, and the based-on versions and deltas for the prompt.
import fs from 'node:fs';
import path from 'node:path';
import { ensureRepo, commitAll, diff as docDiff, findCommit, headOf } from '../docs/doc-history.ts';
import type { Action } from './actions.ts';
import { git } from './git.ts';

// Doc each action writes; its first-line `<!-- based-on: file@sha, … -->` names the inputs it was built from.
export const OUTPUT_DOC: Partial<Record<string, string>> = {
  analyze: 'analysis.md', options: 'design-options.md', design: 'design.md', plan: 'PLAN.md',
  implement: 'implement-report.md', 'test-checklist': 'test-checklist.md',
};
const BASED_ON_RE = /^<!--\s*based-on:\s*(.*?)\s*-->$/;

// First-line based-on pairs of a task doc. An unreadable or malformed line means "not based on anything".
export function basedOnPairs(work: string, file: string): { file: string; sha: string }[] {
  let text: string;
  try {
    text = fs.readFileSync(path.join(work, file), 'utf8');
  } catch {
    return [];
  }
  const m = BASED_ON_RE.exec(text.split(/\r?\n/, 1)[0] ?? '');
  if (!m) return [];
  return (m[1] ?? '').split(',').map((part) => {
    const at = part.lastIndexOf('@');
    return at > 0 ? { file: part.slice(0, at).trim(), sha: part.slice(at + 1).trim() } : null;
  }).filter((p): p is { file: string; sha: string } => !!p && !!p.file && !!p.sha);
}

// Writes changes/<input>.diff from a commit to HEAD; ignored by the history repo, so never committed.
export function writeChangeDiff(work: string, input: string, from: string, head: string, warnings: string[]): boolean {
  try {
    const patch = docDiff(work, input, from, head);
    if (!patch?.trim()) return false;
    const file = path.join(work, 'changes', `${input}.diff`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, patch);
    return true;
  } catch (e) {
    warnings.push(`${input}: ${(e as Error).message}`);
    return false;
  }
}

// True when the repo has a HEAD; a repo with no commits yet is not an error (git rev-parse -q exits 1).
function hasCommits(work: string): boolean {
  try {
    git(work, ['rev-parse', '--verify', '-q', 'HEAD']);
    return true;
  } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
}

export interface HistoryBefore {
  runNo: number;
  versions: string[];
  deltas: string[];
  warnings: string[];
}

// Task history before a run (docs/09-context-and-versioning.md §2.5–2.7): commit manual edits, number
// the run from the `run ` commits, and prepare the version / delta lines for the prompt. Never throws:
// a broken history repo or a failed git call comes back as a warning for the run log.
export function historyBefore(work: string, key: string, actionId: string, action: Action, target?: string | null): HistoryBefore {
  const warnings: string[] = [];
  // changes/ holds this run's deltas only: an older diff left behind would read as a change since the last review.
  try {
    fs.rmSync(path.join(work, 'changes'), { recursive: true, force: true });
  } catch (e) {
    warnings.push(`changes: ${(e as Error).message}`);
  }
  let runNo = 1;
  let head: string | null = null;
  try {
    const made = ensureRepo(work);
    if (typeof made === 'object' && made.recreated) warnings.push('history repo was broken and has been recreated');
  } catch (e) {
    warnings.push(`repo: ${(e as Error).message}`);
  }
  // Without its own .git the plain git calls below would walk up and read the FE repo's log and HEAD.
  if (!fs.existsSync(path.join(work, '.git'))) return { runNo, versions: [], deltas: [], warnings };
  try {
    commitAll(work, 'manual edits');
  } catch (e) {
    warnings.push(`manual edits: ${(e as Error).message}`);
  }
  try {
    if (hasCommits(work)) {
      runNo = git(work, ['log', '--format=%s']).split('\n').filter((s) => s.startsWith('run ')).length + 1;
      head = git(work, ['rev-parse', 'HEAD']);
    }
  } catch (e) {
    warnings.push(`history: ${(e as Error).message}`);
  }

  const versions: string[] = [];
  for (const file of action.inputs || []) {
    try {
      const sha = headOf(work, file);
      if (sha) versions.push(`${file}@${sha}`);
    } catch (e) {
      warnings.push(`${file}: ${(e as Error).message}`);
    }
  }

  const deltas: string[] = [];
  if (!head) return { runNo, versions, deltas, warnings };
  // A previous review of the same target: diff its doc inputs from that review commit to now.
  if (actionId === 'review') {
    let prev: string | null = null;
    try {
      prev = findCommit(work, `review(${target})`);
    } catch (e) {
      warnings.push(`previous review: ${(e as Error).message}`);
    }
    if (prev) {
      // diff.patch is never committed, so there is no version to diff: a code re-review reads the full patch.
      for (const file of (action.inputs || []).filter((f) => f !== 'diff.patch')) {
        if (prev !== head) writeChangeDiff(work, file, prev, head, warnings);
      }
      const oldFindings = `.agent-work/${key}/review-${target}.md`;
      deltas.push(target === 'code'
        ? `This is a re-review. The old findings are in ${oldFindings}. diff.patch is not versioned: re-read the whole current .agent-work/${key}/diff.patch and check each old finding first. changes/ holds only the changed PLAN.md, if any.`
        : `This is a re-review. The old findings are in ${oldFindings}; the changes since that review are in .agent-work/${key}/changes/. Check each old finding first, then review the changes.`);
    }
  } else {
    // Re-running a writer step whose doc was built from older input versions: diff each stale input.
    const doc = OUTPUT_DOC[actionId];
    for (const { file, sha } of doc ? basedOnPairs(work, doc) : []) {
      if (!(action.inputs || []).includes(file)) continue;
      try {
        const current = headOf(work, file);
        if (!current || current.startsWith(sha) || !writeChangeDiff(work, file, sha, head, warnings)) continue;
        deltas.push(`${file} has changed since this doc was built on it; the diff is in .agent-work/${key}/changes/${file}.diff. Read it before updating the doc.`);
      } catch (e) {
        warnings.push(`${file}: ${(e as Error).message}`);
      }
    }
  }
  return { runNo, versions, deltas, warnings };
}
