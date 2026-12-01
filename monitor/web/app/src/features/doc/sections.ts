// Splits a markdown source before every ATX heading of level 1 or 2 (`# ` or `## `), except inside a fenced code
// block (``` or ~~~), so a fence is never cut. Joining the pieces gives back the source exactly.
//
// Known limitation: reference-style link definitions (`[id]: url`) do not cross sections, so a link `[x][id]` in one
// section does not resolve against a definition placed in another section.

const HEADING = /^#{1,2}(?=\s|$)/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;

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
