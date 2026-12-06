// Agent docs of a task: the top-level *.md in <cwd of the task's latest event>/.agent-work/<KEY>/. Never creates a worktree to look.
import fs from 'node:fs';
import path from 'node:path';
import { staleOf, type Card } from '../board/board.ts';
import { KEY_RE } from '../runner/actions.ts';

const DOC_ORDER = ['analysis.md', 'design.md', 'PLAN.md', 'implement-report.md', 'review-findings.md', 'test-checklist.md', 'test-results.md'];
const DOC_FILE_RE = /^[\w-][\w.-]*\.md$/;
const DOC_MAX = 200000;

export function docsDir(card: Pick<Card, 'cwd' | 'key'>): string | null {
  return card.cwd && KEY_RE.test(card.key) ? path.join(card.cwd, '.agent-work', card.key) : null;
}

export function agentDocs(card: Card, newestCommit: (dir: string, file: string) => string | null) {
  const dir = docsDir(card);
  if (!dir) return [];
  let files: string[] = [];
  try { files = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile() && DOC_FILE_RE.test(d.name)).map((d) => d.name); } catch { return []; }
  const rank = (f: string) => (DOC_ORDER.includes(f) ? DOC_ORDER.indexOf(f) : DOC_ORDER.length);
  return files.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((f) => {
    const stale = staleOf(dir, f, newestCommit);
    return { label: f, file: f, ...(stale && { stale }) };
  });
}

// The text of a doc, cut to DOC_MAX bytes with a note when it is longer.
export function docText(buf: Buffer): string {
  const text = buf.subarray(0, DOC_MAX).toString('utf8');
  return buf.length > DOC_MAX ? `${text}\n\n… (cắt bớt, file dài ${buf.length} byte)` : text;
}
