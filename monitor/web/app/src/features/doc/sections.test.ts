import { describe, expect, it } from 'vitest';
import { headings, outline, splitSections } from './sections';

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

describe('details and reading time', () => {
  it('starts the collapsed part at the first top-level ## Chi tiết', () => {
    const result = outline('# A\n\ntext\n\n## Chi tiết\n\n### Một\n\n### Hai\n');

    expect(result.sections).toHaveLength(2);
    expect(result.detailsFrom).toBe(1);
    expect(result.sections[1]).toContain('## Chi tiết');
    expect(result.detailsCount).toBe(2);
    expect(result.headings.map((heading) => heading.text)).toEqual(['A', 'Chi tiết', 'Một', 'Hai']);
  });

  it('does not split on ## Chi tiết inside a code fence', () => {
    const result = outline('# A\n\n```md\n## Chi tiết\n```\n\nvăn bản\n');

    expect(result.detailsFrom).toBeNull();
    expect(result.sections).toHaveLength(1);
  });

  it('has no collapsed part when the heading is absent', () => {
    expect(outline('# A\n\nvăn bản\n').detailsFrom).toBeNull();
  });

  it('rounds words above ## Chi tiết to minutes and keeps at least one', () => {
    const prose = (n: number) => Array.from({ length: n }, () => 'một').join(' ');

    expect(outline(prose(357)).minutes).toBe(2);
    expect(outline(prose(238)).minutes).toBe(1);
    expect(outline('').minutes).toBe(1);
  });

  it('does not count code blocks or tables as reading time', () => {
    const prose = Array.from({ length: 357 }, () => 'một').join(' ');
    const source = `${prose}\n\n\`\`\`ts\n${'const x = 1;\n'.repeat(50)}\`\`\`\n\n| a | b |\n| --- | --- |\n| ${'từ '.repeat(200)} | x |\n`;

    expect(outline(source).minutes).toBe(2);
  });
});

describe('headings', () => {
  it('lists headings of levels 1 to 3 only, in order, and ignores fenced code', () => {
    const source = [
      '# Một',
      '',
      '## Hai',
      '',
      '```md',
      '# trong code',
      '### cũng trong code',
      '```',
      '',
      '### Ba',
      '',
      '#### Bốn',
      '',
      '~~~',
      '## vẫn trong code',
      '~~~',
    ].join('\n');

    expect(headings(source).map(({ level, text }) => [level, text])).toEqual([
      [1, 'Một'],
      [2, 'Hai'],
      [3, 'Ba'],
    ]);
  });

  it('keeps Vietnamese letters and turns spaces into hyphens', () => {
    expect(headings('## Kết quả kiểm thử!').map((heading) => heading.id)).toEqual(['kết-quả-kiểm-thử']);
  });

  it('de-duplicates a repeated slug with -2 and -3', () => {
    expect(headings('# A\n## A\n### A').map((heading) => heading.id)).toEqual(['a', 'a-2', 'a-3']);
  });

  it('never gives out an id twice, even when a later heading spells its suffix out', () => {
    expect(headings('# A\n## A\n### A-2').map((heading) => heading.id)).toEqual(['a', 'a-2', 'a-2-2']);
  });

  it('strips a closing hash sequence from the text', () => {
    expect(headings('## Kết quả ##')).toEqual([{ level: 2, text: 'Kết quả', id: 'kết-quả' }]);
  });

  it('lists a setext heading as level 1', () => {
    expect(headings('Tiêu đề\n===\n\nvăn bản')).toEqual([{ level: 1, text: 'Tiêu đề', id: 'tiêu-đề' }]);
  });

  it('lists a heading inside a blockquote', () => {
    expect(headings('> ## Trong quote')).toEqual([{ level: 2, text: 'Trong quote', id: 'trong-quote' }]);
  });

  it('ignores a # line inside a fenced block', () => {
    expect(headings('```md\n# không phải heading\n```')).toEqual([]);
  });

  it('lists a heading inside a list item and takes plain text from inline marks', () => {
    expect(headings('- ## **Đậm** [link](https://x.test)')).toEqual([{ level: 2, text: 'Đậm link', id: 'đậm-link' }]);
  });

  it('reads a CRLF doc like an LF one', () => {
    const source = '# A\n\ntext\n## B\n';
    expect(outline(source.replace(/\n/g, '\r\n'))).toEqual(outline(source));
  });
});
