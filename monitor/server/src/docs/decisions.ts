// The "Cần bạn quyết" questions of an agent doc, and the human's answers to them (docs/14 §7 B).
import fs from 'node:fs';
import path from 'node:path';

export const DECISIONS_FILE = 'decisions.json';
const DECISIONS_BROKEN = 'decisions.json hỏng, không đọc được';
const IMPORTANT_RE = /^>\s*\[!IMPORTANT\]\s*(.*)$/i;
const QUOTE_LINE_RE = /^>\s?(.*)$/;
const ITEM_RE = /^([-*]|\d+\.)\s+(.*)$/;

export interface ImportantQuestion {
  id: string;
  text: string;
}

export type DecisionChoice = 'keep' | 'change' | 'ask-ba';

export interface Decision {
  choice: DecisionChoice;
  note: string;
  question: string;
  at: string;
}

// The answers of every file, by file name, then by question id (q1, q2, …).
export type Decisions = Record<string, Record<string, Decision>>;

// Questions of the first `> [!IMPORTANT]` quote: one per top-level list item; a quote without items is one question.
export function importantQuestions(markdown: string): ImportantQuestion[] {
  const quote: string[] = [];
  let started = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (!started) {
      const marker = IMPORTANT_RE.exec(line);
      if (marker) {
        started = true;
        quote.push(marker[1] ?? '');
      }
      continue;
    }
    const match = QUOTE_LINE_RE.exec(line);
    if (!match) break;
    quote.push(match[1] ?? '');
  }

  // Lines before the first item belong to no question when items exist; continuation lines join their item.
  const items: string[][] = [];
  const lead: string[] = [];
  for (const raw of quote) {
    const line = raw.trim();
    if (line === '') continue;
    const item = ITEM_RE.exec(line);
    if (item) {
      items.push([item[2] ?? '']);
      continue;
    }
    const last = items.at(-1);
    if (last) last.push(line);
    else lead.push(line);
  }
  const texts = items.length > 0 ? items : [lead];
  return texts
    .map((parts) => parts.join(' ').replace(/\s+/g, ' ').trim())
    .filter((text) => text !== '')
    .map((text, i) => ({ id: `q${i + 1}`, text }));
}

// The stored answers; a missing file has none. An unreadable file throws instead of being replaced on the next save.
export function readDecisions(dir: string): Decisions {
  const file = path.join(dir, DECISIONS_FILE);
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Decisions;
  } catch {
    throw new Error(DECISIONS_BROKEN);
  }
}

export function writeDecisions(dir: string, decisions: Decisions): void {
  fs.writeFileSync(path.join(dir, DECISIONS_FILE), JSON.stringify(decisions, null, 2));
}
