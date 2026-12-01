import { describe, expect, it } from 'vitest';
import { splitSections } from './sections';

describe('splitSections', () => {
  it('splits before every level 1 and 2 heading and joins back to the source', () => {
    const source = '# A\n\ntext\n## B\nx\n### không tách\n# C';
    const sections = splitSections(source);

    expect(sections).toEqual(['# A\n\ntext\n', '## B\nx\n### không tách\n', '# C']);
    expect(sections.join('')).toBe(source);
  });

  it('does not split on a heading inside a backtick fence', () => {
    const source = '# Mở đầu\n\n```md\n# không phải heading\n## cũng không\n```\n\n## Sau\n';
    const sections = splitSections(source);

    expect(sections).toHaveLength(2);
    expect(sections[0]).toContain('# không phải heading');
    expect(sections[0]).toContain('```\n\n');
    expect(sections.join('')).toBe(source);
  });

  it('does not split inside a tilde fence, and a shorter closer does not end it', () => {
    const source = '~~~~\n## trong\n```\n# vẫn trong\n~~~~\n## ngoài\n';
    const sections = splitSections(source);

    expect(sections).toEqual(['~~~~\n## trong\n```\n# vẫn trong\n~~~~\n', '## ngoài\n']);
    expect(sections.join('')).toBe(source);
  });

  it('keeps a document without headings as one section, and an empty source as none', () => {
    expect(splitSections('chỉ văn bản\n\n- mục')).toEqual(['chỉ văn bản\n\n- mục']);
    expect(splitSections('')).toEqual([]);
  });

  it('does not treat #tag (no space after #) as a heading', () => {
    const source = 'abc\n#tag\nxyz\n';
    expect(splitSections(source)).toEqual([source]);
  });
});
