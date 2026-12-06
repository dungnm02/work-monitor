// The doc's outline from one markdown parse: the sections the renderer draws one by one (cut before every top-level
// heading of level 1 or 2), and the h1–h3 headings with their TOC ids, setext and nested headings included.
// marked's lexer (the parser Streamdown splits blocks with) is used because it is fast enough for a 200 KB doc on a
// slow laptop; a full mdast parse took seconds there. Line endings are normalised to \n.
//
// Known limitation: reference-style link definitions (`[id]: url`) do not cross sections, so a link `[x][id]` in one
// section does not resolve against a definition placed in another section.

import { lexer, type Token } from 'marked';

export interface Heading {
  level: 1 | 2 | 3;
  text: string;
  id: string;
}

export interface Outline {
  sections: string[];
  headings: Heading[];
  // How many of `headings` each section holds, in order.
  counts: number[];
  // Index in `sections` of the first top-level `## Chi tiết`, or null when the doc has none.
  detailsFrom: number | null;
  // Level-3 headings inside the collapsed part, for the "Xem chi tiết (N mục)" button.
  detailsCount: number;
  // Reading time in minutes for the part above `## Chi tiết`; code blocks and tables are not counted.
  minutes: number;
}

const WORDS_PER_MINUTE = 238;

// Anchor slug: lowercase, markdown punctuation removed, spaces to hyphens; Vietnamese letters stay.
function slug(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

// The visible text of inline tokens (`**a** [b](u)` → `a b`).
function plain(tokens: Token[]): string {
  return tokens.map((t) => ('tokens' in t && t.tokens ? plain(t.tokens) : 'text' in t ? String(t.text) : '')).join('');
}

// Words in visible text only: fenced code, tables and HTML never count.
function words(tokens: Token[]): number {
  let total = 0;
  for (const token of tokens) {
    if (token.type === 'code' || token.type === 'table' || token.type === 'html') continue;
    if (token.type === 'list') {
      for (const item of token.items) total += words(item.tokens);
      continue;
    }
    if ('tokens' in token && token.tokens) {
      total += words(token.tokens);
      continue;
    }
    if ('text' in token) total += String(token.text).match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  }
  return total;
}

// One cache entry: the doc dialog asks for the outline of the same source from the TOC and from the renderer.
let cached: { source: string; outline: Outline } | null = null;

export function outline(source: string): Outline {
  if (cached?.source === source) return cached.outline;
  const src = source.replace(/\r\n?/g, '\n');
  const used = new Set<string>();
  const result: Outline = { sections: [], headings: [], counts: [], detailsFrom: null, detailsCount: 0, minutes: 1 };
  let count = 0;
  let beforeDetails = 0;

  const visit = (token: Token) => {
    if (token.type === 'heading' && token.depth >= 1 && token.depth <= 3) {
      const text = plain(token.tokens ?? []).trim();
      const base = slug(text);
      // Probe the free suffix: a heading whose text is `A 2` must not take the id given to a repeated `A`.
      let id = base;
      for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
      used.add(id);
      result.headings.push({ level: token.depth as 1 | 2 | 3, text, id });
      count += 1;
      if (result.detailsFrom !== null && token.depth === 3) result.detailsCount += 1;
      return;
    }
    if (token.type === 'list') for (const item of token.items) for (const child of item.tokens) visit(child);
    else if (token.type === 'blockquote') for (const child of token.tokens ?? []) visit(child);
  };

  // `raw` is not always verbatim (marked trims some newlines), so each token is found by searching forward from the
  // previous one; a heading cut is its found position.
  let cursor = 0;
  let from = 0;
  for (const token of lexer(src, { gfm: true })) {
    const at = token.raw ? src.indexOf(token.raw, cursor) : -1;
    if (token.type === 'heading' && token.depth <= 2 && at > from) {
      result.sections.push(src.slice(from, at));
      result.counts.push(count);
      count = 0;
      from = at;
    }
    // The detail heading belongs to the collapsed part, so it starts a new section even at position 0.
    const isDetails = token.type === 'heading' && token.depth === 2 && plain(token.tokens ?? []).trim() === 'Chi tiết';
    if (isDetails && result.detailsFrom === null) {
      result.detailsFrom = result.sections.length;
    } else if (result.detailsFrom === null) {
      beforeDetails += words([token]);
    }
    if (at >= 0) cursor = at + token.raw.length;
    visit(token);
  }
  if (src.length > from) {
    result.sections.push(src.slice(from));
    result.counts.push(count);
  }

  result.minutes = Math.max(1, Math.round(beforeDetails / WORDS_PER_MINUTE));
  cached = { source, outline: result };
  return result;
}

export function headings(source: string): Heading[] {
  return outline(source).headings;
}

export function splitSections(source: string): string[] {
  return outline(source).sections;
}
