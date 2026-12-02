// Splits a markdown source before every ATX heading of level 1 or 2 (`# ` or `## `), except inside a fenced code
// block (``` or ~~~), so a fence is never cut. Joining the pieces gives back the source exactly.
//
// Known limitation: reference-style link definitions (`[id]: url`) do not cross sections, so a link `[x][id]` in one
// section does not resolve against a definition placed in another section.

const HEADING = /^#{1,2}(?=\s|$)/;
const HEADING_1_TO_3 = /^ {0,3}(#{1,3})(?=\s|$)(.*?)\s*$/;
const CLOSING_HASHES = /\s+#+\s*$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;

export interface Heading {
  level: 1 | 2 | 3;
  text: string;
  id: string;
}

// Anchor slug: lowercase, markdown punctuation removed, spaces to hyphens; Vietnamese letters stay.
function slug(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

// ATX headings 1 to 3 outside fenced code, in document order, with de-duplicated anchor ids.
export function headings(source: string): Heading[] {
  const used = new Set<string>();
  const list: Heading[] = [];
  let fence: string | null = null;

  for (const line of source.split(/(?<=\n)/)) {
    if (fence !== null) {
      const marker = FENCE_CLOSE.exec(line)?.[1];
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    const marker = FENCE_OPEN.exec(line)?.[1];
    if (marker) {
      fence = marker;
      continue;
    }
    const match = HEADING_1_TO_3.exec(line);
    const length = match?.[1]?.length;
    if (length !== 1 && length !== 2 && length !== 3) continue;

    const text = (match?.[2] ?? '').replace(CLOSING_HASHES, '').trim();
    const base = slug(text);
    // Probe the free suffix: a heading whose text is `A 2` must not take the id given to a repeated `A`.
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
    used.add(id);
    list.push({ level: length, text, id });
  }
  return list;
}

export function splitSections(source: string): string[] {
  const sections: string[] = [];
  let current = '';
  let fence: string | null = null;

  for (const line of source.split(/(?<=\n)/)) {
    if (fence !== null) {
      const marker = FENCE_CLOSE.exec(line)?.[1];
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    } else {
      const marker = FENCE_OPEN.exec(line)?.[1];
      if (marker) fence = marker;
      else if (current !== '' && HEADING.test(line)) {
        sections.push(current);
        current = '';
      }
    }
    current += line;
  }
  if (current !== '') sections.push(current);
  return sections;
}
