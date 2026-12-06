// Splits a markdown source before every top-level heading of level 1 or 2, using the same parser that renders the
// document, so a fence is never cut and a heading inside a blockquote or list is not cut. Joining the pieces gives
// back the source exactly.
//
// Known limitation: reference-style link definitions (`[id]: url`) do not cross sections, so a link `[x][id]` in one
// section does not resolve against a definition placed in another section.

import type { Heading as MdastHeading, Nodes, Root } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { toString as mdastToString } from 'mdast-util-to-string';
import { gfm } from 'micromark-extension-gfm';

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

// GFM like the renderer, so a line the renderer draws as a heading is a heading here too.
function parse(source: string): Root {
  return fromMarkdown(source, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
}

// Every heading node in document order, whatever block it sits in (setext, blockquote, list item).
function collectHeadings(node: Nodes, out: MdastHeading[]): void {
  if (node.type === 'heading') out.push(node);
  if ('children' in node) for (const child of node.children) collectHeadings(child, out);
}

// Headings of levels 1 to 3 anywhere in the tree, with de-duplicated anchor ids.
export function headings(source: string): Heading[] {
  const used = new Set<string>();
  const list: Heading[] = [];
  const nodes: MdastHeading[] = [];
  collectHeadings(parse(source), nodes);

  for (const node of nodes) {
    if (node.depth !== 1 && node.depth !== 2 && node.depth !== 3) continue;

    const text = mdastToString(node).trim();
    const base = slug(text);
    // Probe the free suffix: a heading whose text is `A 2` must not take the id given to a repeated `A`.
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
    used.add(id);
    list.push({ level: node.depth, text, id });
  }
  return list;
}

// Cuts only at root-level headings: one inside a quote or list item stays in its section.
export function splitSections(source: string): string[] {
  if (source === '') return [];
  const cuts: number[] = [];
  for (const node of parse(source).children) {
    if (node.type !== 'heading' || node.depth > 2) continue;
    const offset = node.position?.start.offset;
    if (offset !== undefined && offset > 0) cuts.push(offset);
  }
  if (cuts.length === 0) return [source];

  const sections: string[] = [];
  let from = 0;
  for (const cut of cuts) {
    sections.push(source.slice(from, cut));
    from = cut;
  }
  sections.push(source.slice(from));
  return sections;
}
