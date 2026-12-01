import { describe, expect, it } from 'vitest';
import { COLLAPSE_CHARS, countChanges, hunksOf, pathOf, shouldCollapse, splitDiff } from './parse';

const file = (path: string, body = '@@ -1 +1 @@\n-a\n+b\n') =>
  `diff --git a/${path} b/${path}\nindex 111..222 100644\n--- a/${path}\n+++ b/${path}\n${body}`;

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

  it('returns the hunks from the first @@ line, or null for binary entries', () => {
    expect(hunksOf(file('a.ts', '@@ -1 +1 @@\n-a\n+b'))).toBe('@@ -1 +1 @@\n-a\n+b');
    expect(hunksOf('diff --git a/i.png b/i.png\nBinary files /dev/null and b/i.png differ')).toBeNull();
  });
});
