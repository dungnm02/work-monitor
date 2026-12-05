// Pure helpers for the diff dialog: split the server's unified diff into one chunk per file and decide what starts collapsed.

// A file whose diff text is longer than this starts collapsed (characters, not bytes: cheap to count).
export const COLLAPSE_CHARS = 50 * 1024;

const COLLAPSED_PATH = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.min\.(js|css)$|(^|\/)dist\//;

export interface DiffChunk {
  path: string;
  text: string;
  untracked: boolean;
}

export interface ParsedDiff {
  // Text before the first "diff --git" (agent still running, output cut short, "no changes").
  head: string;
  files: DiffChunk[];
}

const FILE_START = /^diff --git /m;

export function splitDiff(text: string): ParsedDiff {
  const at = text.search(FILE_START);
  if (at < 0) return { head: text.trim(), files: [] };
  const head = text.slice(0, at).trim();
  const files = text
    .slice(at)
    .split(/^(?=diff --git )/m)
    .map((chunk) => ({
      path: pathOf(chunk.split('\n', 1)[0] ?? ''),
      text: chunk.replace(/\n+$/, '\n'),
      // The server writes "(untracked)" on the header line right after "diff --git".
      untracked: chunk.split('\n', 3).some((line) => line.endsWith('(untracked)')),
    }));
  return { head, files };
}

// "diff --git a/<old> b/<new>": the new path is what the board shows.
export function pathOf(headerLine: string): string {
  const m = /^diff --git a\/.+? b\/(.+)$/.exec(headerLine);
  return m?.[1] ?? headerLine;
}

// A new or deleted file (git's header, untracked ones included) has one side only: two columns would leave half empty.
export function isWholeFile(chunk: DiffChunk): boolean {
  return /^(new|deleted) file mode /m.test(chunk.text);
}

export function shouldCollapse(path: string, text: string): boolean {
  return COLLAPSED_PATH.test(path) || text.length > COLLAPSE_CHARS;
}

export function countChanges(text: string): { added: number; deleted: number } {
  let added = 0;
  let deleted = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++ ')) added++;
    else if (line.startsWith('-') && !line.startsWith('--- ')) deleted++;
  }
  return { added, deleted };
}

// The patch the diff library takes: the "--- " / "+++ " pair right before the first @@ line, then the hunks.
// The library builds no rows without the file header, so a diff with no header gets one made from `path`.
// Null for binary or empty entries (no @@ line).
export function hunksOf(text: string, path: string): string | null {
  const at = text.search(/^@@ /m);
  if (at < 0) return null;
  const before = text.slice(0, at);
  const header = /(^|\n)(--- [^\n]*\n\+\+\+ [^\n]*\n)$/.exec(before);
  if (header) return header[2] + text.slice(at);
  return `--- a/${path}\n+++ b/${path}\n${text.slice(at)}`;
}
