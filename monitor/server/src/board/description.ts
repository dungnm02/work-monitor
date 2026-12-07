// Pure parser and required-field rules for the sub-task description template
// (docs/13-peer-review.md §2–3). No I/O: the caller passes the raw Jira description
// (wiki/plain text or ADF JSON) plus optional context.

export interface Sections {
  what: string | null;
  why: string | null;
  analyze: string | null;
  ba: string | null;
  ui: string | null;
  design: string | null;
  pr: string | null;
}

// A phase id (PHASES / JIRA_PHASES) or one of the two review kinds.
export type SubtaskKind = string | 'review-design' | 'review-code';

export interface Missing {
  field: keyof Sections;
  level: 'warn' | 'block';
  reason: string;
}

export interface MissingContext {
  size?: string | null;
  fallback?: Sections | null;
  confluenceHost?: (url: string) => boolean;
}

const emptySections = (): Sections => ({ what: null, why: null, analyze: null, ba: null, ui: null, design: null, pr: null });

// --- Description parsing -------------------------------------------------------------------

type HeadingKey = 'what' | 'why' | 'analyze' | 'related' | 'pr';
type ItemKey = 'ba' | 'ui' | 'design';

const BULLET_RE = /^[-*+•]\s/;

// Heading words, after decoration is stripped. "need"/"needs" are both accepted.
function sectionOf(head: string): HeadingKey | null {
  const h = head.toLowerCase().replace(/\s+/g, ' ').replace(/[*_:.\s]+$/, '').trim();
  if (/^what\s+needs?\s+to\s+be\s+done$/.test(h)) return 'what';
  if (/^why\s+it\s+(?:must|needs?\s+to)\s+be\s+done$/.test(h)) return 'why';
  if (/^analy[sz]e?s?$/.test(h)) return 'analyze';
  if (/^related\s+documents?$/.test(h)) return 'related';
  if (/^pr$|^pull request$/.test(h)) return 'pr';
  return null;
}

function cleanInline(text: string): string {
  return text.replace(/^[*_]+/, '').replace(/\*+$/, '').trim();
}

// One description line -> the heading it is, plus any content written after its colon.
function headingOf(line: string): { key: HeadingKey; rest: string } | null {
  let s = line.trim();
  s = s.replace(/^h[1-6]\.\s*/i, '').replace(/^#{1,6}\s*/, '').replace(/^[*_]+/, '');
  const colon = s.indexOf(':');
  const key = sectionOf(colon < 0 ? s : s.slice(0, colon));
  if (!key) return null;
  return { key, rest: colon < 0 ? '' : cleanInline(s.slice(colon + 1)) };
}

// `- BA:`, `* BA:`, `BA:` and `**BA:**` -> the item and its inline value.
function itemOf(line: string): { key: ItemKey; rest: string } | null {
  const m = /^(?:[-*+•]\s*|\*+)?\s*(ba|ui|design)\s*:\s*(.*)$/i.exec(line.trim());
  if (!m) return null;
  const key = (m[1] ?? '').toLowerCase() as ItemKey;
  return { key, rest: cleanInline(m[2] ?? '') };
}

interface Json {
  [key: string]: unknown;
}

const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

// ADF inline content -> text, with a link's href appended unless the text already holds it.
function adfInline(nodes: unknown[]): string {
  let text = '';
  const visit = (node: unknown): void => {
    if (!isRecord(node)) return;
    if (node.type === 'text' && typeof node.text === 'string') {
      text += node.text;
      const marks = Array.isArray(node.marks) ? node.marks : [];
      for (const mark of marks) {
        if (!isRecord(mark) || mark.type !== 'link' || !isRecord(mark.attrs)) continue;
        const href = mark.attrs.href;
        if (typeof href === 'string' && href && !text.includes(href)) text += ` ${href}`;
      }
      return;
    }
    if (node.type === 'hardBreak') {
      text += '\n';
      return;
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  nodes.forEach(visit);
  return text;
}

// ADF block nodes -> one line per paragraph / heading / list item (list items prefixed "- ").
function adfLines(node: unknown): string[] {
  if (!isRecord(node)) return [];
  const type = typeof node.type === 'string' ? node.type : '';
  const content = Array.isArray(node.content) ? node.content : [];
  switch (type) {
    case 'doc':
    case 'bulletList':
    case 'orderedList':
    case 'blockquote':
      return content.flatMap(adfLines);
    case 'listItem': {
      const text = content.flatMap(adfLines).map((l) => l.trim()).filter(Boolean).join(' ');
      return text ? [`- ${text}`] : [];
    }
    case 'paragraph':
    case 'heading':
      return adfInline(content).split('\n').map((l) => l.trim()).filter(Boolean);
    case 'text':
      return typeof node.text === 'string' ? [node.text] : [];
    default:
      return content.flatMap(adfLines);
  }
}

function adfText(description: unknown): string | null {
  if (!isRecord(description) || description.type !== 'doc' || !Array.isArray(description.content)) return null;
  return adfLines(description).join('\n');
}

// Description (wiki/plain text or ADF) -> the template's sections. null = heading absent,
// '' = heading present but empty. Values are trimmed.
export function descriptionSections(description: unknown): Sections {
  const out = emptySections();
  const text = typeof description === 'string' ? description : adfText(description);
  if (text === null) return out;

  const body: Partial<Record<keyof Sections, string[]>> = {};
  const present = new Set<keyof Sections>();
  let section: HeadingKey | null = null;
  let item: ItemKey | null = null;

  const add = (key: keyof Sections, line: string): void => {
    present.add(key);
    if (line) (body[key] ??= []).push(line);
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const heading = headingOf(line);
    if (heading) {
      section = heading.key;
      item = null;
      if (heading.key !== 'related') add(heading.key, heading.rest);
      continue;
    }
    if (section === 'related') {
      const found = itemOf(line);
      if (found) {
        item = found.key;
        add(found.key, found.rest);
      } else if (item && !BULLET_RE.test(line)) {
        add(item, line);
      }
      continue;
    }
    if (section) add(section, line);
  }

  for (const key of Object.keys(body) as (keyof Sections)[]) out[key] = (body[key] ?? []).join('\n').trim();
  for (const key of present) if (out[key] === null) out[key] = '';
  return out;
}

// --- Required fields -----------------------------------------------------------------------

type Expect = 'url' | 'pr' | 'confluence';

interface FieldRule {
  field: keyof Sections;
  level: Missing['level'];
  reason: string;
  na?: boolean | 'sizeS'; // N/A alone counts as filled; 'sizeS' also needs ctx.size === 'S'
  fallback?: boolean; // an empty value may come from the Analyze sub-task
  expect?: Expect;
  badReason?: string; // reason when the value is not the expected link
}

// Design/Implement/Self test (and any JIRA_PHASES id): What/Why may be empty and fall back to Analyze.
const PHASE_WHAT: FieldRule = { field: 'what', level: 'warn', reason: 'Thiếu What (việc cần làm)', fallback: true };
const PHASE_WHY: FieldRule = { field: 'why', level: 'warn', reason: 'Thiếu Why (vì sao phải làm)', fallback: true };
const PHASE_RULES: FieldRule[] = [PHASE_WHAT, PHASE_WHY];

// docs/13-peer-review.md §3, one row per column.
const RULES: Record<string, FieldRule[]> = {
  analyze: [
    { field: 'what', level: 'warn', reason: 'Thiếu What (việc cần làm)' },
    { field: 'why', level: 'warn', reason: 'Thiếu Why (vì sao phải làm)' },
    { field: 'analyze', level: 'warn', reason: 'Thiếu Analyze (ghi chú phân tích bạn điền trước khi chạy Analyze)' },
    { field: 'ba', level: 'warn', reason: 'Thiếu BA (link tài liệu BA)', na: true },
    { field: 'ui', level: 'warn', reason: 'Thiếu UI (link tài liệu UI)', na: true },
  ],
  design: [
    PHASE_WHAT,
    PHASE_WHY,
    {
      field: 'design', level: 'warn', reason: 'Thiếu Design (link Confluence)',
      na: 'sizeS', expect: 'url', badReason: 'Design không phải link',
    },
  ],
  implement: [
    PHASE_WHAT,
    PHASE_WHY,
    { field: 'pr', level: 'warn', reason: 'Thiếu PR (link pull request)', expect: 'url', badReason: 'PR không phải link' },
  ],
  'review-design': [
    { field: 'what', level: 'warn', reason: 'Thiếu What (việc cần làm)' },
    { field: 'why', level: 'warn', reason: 'Thiếu Why (vì sao phải làm)' },
    {
      field: 'design', level: 'block', reason: 'Thiếu Design (link Confluence)',
      expect: 'confluence', badReason: 'Design không phải link Confluence đọc được',
    },
  ],
  'review-code': [
    { field: 'what', level: 'warn', reason: 'Thiếu What (việc cần làm)' },
    { field: 'why', level: 'warn', reason: 'Thiếu Why (vì sao phải làm)' },
    {
      field: 'pr', level: 'block', reason: 'Thiếu PR (link pull request)',
      expect: 'pr', badReason: 'PR không phải link pull request',
    },
  ],
};

const isFilled = (value: string | null): value is string => value !== null && value.trim() !== '';

const urlsIn = (text: string): string[] =>
  (text.match(/https?:\/\/[^\s<>"'`]+/gi) ?? []).map((url) => url.replace(/[.,;:!?)\]'"*]+$/, ''));

function isPullRequestUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return /^https?:$/.test(url.protocol) && /\/(?:pull|pull-requests|merge_requests)\//.test(url.pathname.toLowerCase());
  } catch {
    return false;
  }
}

// First URL in the Design item that canRead accepts: the page a design review fetches (docs/13 §5.2 step 1). Null when none.
export function designUrl(description: unknown, canRead: (url: string) => boolean): string | null {
  const design = descriptionSections(description).design;
  return design ? urlsIn(design).find((url) => canRead(url)) ?? null : null;
}

// First pull-request URL in the PR section: what a peer code review reads (docs/13 §5.1 step 1). Null when absent.
export function pullRequestUrl(description: unknown): string | null {
  const pr = descriptionSections(description).pr;
  return pr ? urlsIn(pr).find(isPullRequestUrl) ?? null : null;
}

function matches(expect: Expect, value: string, ctx: MissingContext): boolean {
  const urls = urlsIn(value);
  if (!urls.length) return false;
  if (expect === 'url') return true;
  if (expect === 'pr') return urls.some(isPullRequestUrl);
  if (!ctx.confluenceHost) return true;
  return urls.some((url) => {
    try {
      return ctx.confluenceHost?.(url) === true;
    } catch {
      return false;
    }
  });
}

// What the rule checks: the section's value, or the Analyze sub-task's value for What/Why.
function valueOf(rule: FieldRule, sections: Sections, ctx: MissingContext): string | null {
  const own = sections[rule.field];
  if (isFilled(own)) return own;
  const fallback = rule.fallback ? ctx.fallback?.[rule.field] ?? null : null;
  return isFilled(fallback) ? fallback : own;
}

// Missing required fields for one sub-task kind. Levels follow docs/13 §3: warn still runs, block does not.
export function missingFields(kind: SubtaskKind, sections: Sections, ctx: MissingContext = {}): Missing[] {
  const out: Missing[] = [];
  for (const rule of (Object.hasOwn(RULES, kind) ? RULES[kind] : undefined) ?? PHASE_RULES) {
    const missing: Missing = { field: rule.field, level: rule.level, reason: rule.reason };
    const value = valueOf(rule, sections, ctx);
    if (!isFilled(value)) {
      out.push(missing);
      continue;
    }
    if (value.trim().toLowerCase() === 'n/a') {
      const sizeS = (ctx.size ?? '').trim().toUpperCase() === 'S';
      if (rule.na === true || (rule.na === 'sizeS' && sizeS)) continue;
      out.push(missing);
      continue;
    }
    if (rule.expect && !matches(rule.expect, value, ctx)) out.push({ ...missing, reason: rule.badReason ?? rule.reason });
  }
  return out;
}
