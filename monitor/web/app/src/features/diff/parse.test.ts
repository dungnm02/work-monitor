import { DiffFile } from '@git-diff-view/core';
import { describe, expect, it } from 'vitest';
import { COLLAPSE_CHARS, countChanges, hunksOf, isWholeFile, pathOf, shouldCollapse, splitDiff } from './parse';

const file = (path: string, body = '@@ -1 +1 @@\n-a\n+b\n') =>
  `diff --git a/${path} b/${path}\nindex 111..222 100644\n--- a/${path}\n+++ b/${path}\n${body}`;

describe('isWholeFile', () => {
  const chunk = (text: string) => ({ path: 'a.ts', text, untracked: false });

  it('is true for a new or deleted file, and false for a changed one', () => {
    expect(isWholeFile(chunk('diff --git a/a.ts b/a.ts\nnew file mode 100644\n@@ -0,0 +1 @@\n+x\n'))).toBe(true);
    expect(isWholeFile(chunk('diff --git a/a.ts b/a.ts\ndeleted file mode 100644\n@@ -1 +0,0 @@\n-x\n'))).toBe(true);
    expect(isWholeFile(chunk(file('a.ts')))).toBe(false);
  });
});

describe('splitDiff', () => {
  it('keeps text before the first diff --git as head notes', () => {
    const text = `(agent đang chạy — diff chưa xong)\n\n${file('src/a.ts')}`;
    const { head, files } = splitDiff(text);
    expect(head).toBe('(agent đang chạy — diff chưa xong)');
    expect(files.map((f) => f.path)).toEqual(['src/a.ts']);
  });

  it('splits one chunk per file and keeps each file text whole', () => {
    const a = file('src/a.ts');
    const b = file('src/b.ts', '@@ -0,0 +1 @@\n+new\n');
    const { head, files } = splitDiff(`${a}${b}`);
    expect(head).toBe('');
    expect(files.map((f) => f.text)).toEqual([a, b]);
  });

  it('returns no files and the whole text as head when there is no diff', () => {
    expect(splitDiff('(không có thay đổi)')).toEqual({ head: '(không có thay đổi)', files: [] });
    expect(splitDiff('')).toEqual({ head: '', files: [] });
  });

  it('marks untracked files from the server header', () => {
    const text = 'diff --git a/new.txt b/new.txt\nnew file mode 100644 (untracked)\n@@ -0,0 +1 @@\n+x\n';
    expect(splitDiff(text).files).toMatchObject([{ path: 'new.txt', untracked: true }]);
    expect(splitDiff(file('tracked.ts')).files).toMatchObject([{ untracked: false }]);
  });
});

describe('pathOf', () => {
  it('reads the new path from the diff --git line', () => {
    expect(pathOf('diff --git a/src/x.ts b/src/x.ts')).toBe('src/x.ts');
    expect(pathOf('diff --git a/old name.md b/new name.md')).toBe('new name.md');
  });
});

describe('shouldCollapse', () => {
  it('collapses lockfiles, minified bundles and dist output by path', () => {
    for (const p of [
      'package-lock.json',
      'app/yarn.lock',
      'pnpm-lock.yaml',
      'web/lib/x.min.js',
      'x.min.css',
      'dist/app.js',
      'pkg/dist/a.js',
    ]) {
      expect(shouldCollapse(p, 'small'), p).toBe(true);
    }
  });

  it('does not collapse ordinary source files by path', () => {
    for (const p of ['src/distance.ts', 'lock.json', 'docs/dist-notes.md', 'src/min.js']) {
      expect(shouldCollapse(p, 'small'), p).toBe(false);
    }
  });

  it('collapses any file whose diff text is over 50 KB', () => {
    expect(shouldCollapse('src/a.ts', 'x'.repeat(COLLAPSE_CHARS))).toBe(false);
    expect(shouldCollapse('src/a.ts', 'x'.repeat(COLLAPSE_CHARS + 1))).toBe(true);
  });
});

describe('countChanges and hunksOf', () => {
  it('counts added and deleted lines, not the +++ / --- headers', () => {
    expect(countChanges(file('a.ts', '@@ -1,2 +1,2 @@\n-a\n-b\n+c\n'))).toEqual({ added: 1, deleted: 2 });
  });

  it('returns the --- / +++ pair and the hunks, without the diff --git and index lines', () => {
    expect(hunksOf(file('a.ts', '@@ -1 +1 @@\n-a\n+b\n'), 'a.ts')).toBe('--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n');
  });

  it('keeps the header the server wrote for an untracked file', () => {
    const text = 'diff --git a/n.ts b/n.ts\nnew file mode 100644 (untracked)\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1 @@\n+x\n';
    expect(hunksOf(text, 'n.ts')).toBe('--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1 @@\n+x\n');
  });

  it('builds the header from the path when the text has none', () => {
    expect(hunksOf('@@ -1 +1 @@\n-a\n+b\n', 'src/x.ts')).toBe('--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1 +1 @@\n-a\n+b\n');
  });

  it('returns null for binary entries and empty text', () => {
    expect(hunksOf('diff --git a/i.png b/i.png\nBinary files /dev/null and b/i.png differ', 'i.png')).toBeNull();
    expect(hunksOf('', 'x')).toBeNull();
  });
});

// The real diff library (no stub): a chunk that gives no rows here shows the file name and nothing else.
function rowsOf(path: string, chunkText: string) {
  const hunks = hunksOf(chunkText, path);
  if (hunks === null) throw new Error(`no hunks for ${path}`);
  const f = new DiffFile(path, '', path, '', [hunks], 'ts', 'ts');
  f.initTheme('light');
  f.init();
  f.buildSplitDiffLines();
  f.buildUnifiedDiffLines();
  return { split: f.splitLineLength, unified: f.unifiedLineLength };
}

describe('the diff library gets rows from hunksOf', () => {
  it('builds split and unified rows for a tracked change', () => {
    const text = file('src/app.ts', '@@ -1 +1 @@\n-export const a = 1;\n+export const a = "Xin chào";\n');
    expect(rowsOf('src/app.ts', text).split).toBeGreaterThan(0);
    expect(rowsOf('src/app.ts', text).unified).toBeGreaterThan(0);
  });

  it('builds rows for an untracked file as an all-added diff', () => {
    const text = [
      'diff --git a/src/filter.ts b/src/filter.ts',
      'new file mode 100644 (untracked)',
      '--- /dev/null',
      '+++ b/src/filter.ts',
      '@@ -0,0 +1 @@',
      '+export const active = (xs: { done: boolean }[]) => xs.filter((x) => !x.done);',
      '',
    ].join('\n');
    const rows = rowsOf('src/filter.ts', text);
    expect(rows.split).toBeGreaterThan(0);
    expect(rows.unified).toBeGreaterThan(0);
  });

  it('builds rows for a multi-hunk file', () => {
    const text = file(
      'src/big.ts',
      '@@ -1,3 +1,3 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n const c = 4;\n' +
        '@@ -40,3 +40,4 @@\n x();\n+y();\n z();\n w();\n' +
        '@@ -90,2 +91,2 @@\n-old();\n+new();\n',
    );
    const rows = rowsOf('src/big.ts', text);
    expect(rows.split).toBeGreaterThan(0);
    expect(rows.unified).toBeGreaterThan(0);
  });
});
