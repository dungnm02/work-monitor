import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { applyEdits, buildSkill, parseSkill } from '../src/agents/skill-form.ts';

const SKILLS = path.join(import.meta.dirname, '..', '..', '..', '.agents', 'skills');
const real = () => fs.readdirSync(SKILLS).map((n): [string, string] => [n, fs.readFileSync(path.join(SKILLS, n, 'SKILL.md'), 'utf8')]);
const humanBlock = (text: string): string => {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const start = lines.indexOf('### Write for the human (docs/14)');
  if (start < 0) return '';
  const end = lines.indexOf('', start);
  return lines.slice(start, end < 0 ? undefined : end).join('\n');
};
const TEXT = '---\nname: demo\ndescription: Old one\n---\n\n# demo\n\nPreamble here.\n\n## Input\nSome input.\n\n## Rules\n```md\n## not a heading\n```\nA rule.\n\n## Report status (Work Monitor)\nLocked body.\n';

// Edits that keep every section as the file has it; tests override one field at a time.
interface EditsFixture { version: string; description: string; preamble: string; sections: Array<{ heading: string; body: string }> }
const edits = (text: string, over: Partial<EditsFixture> = {}): EditsFixture => {
  const p = parseSkill(text);
  return { version: p.version, description: p.description, preamble: p.preamble, sections: p.sections.map((s) => ({ heading: s.heading, body: s.body })), ...over };
};

test('round trip: every real SKILL.md rebuilds byte for byte', () => {
  const all = real();
  assert.ok(all.length >= 6, 'found the skill folders');
  for (const [name, text] of all) assert.equal(buildSkill(parseSkill(text)), text, name);
});

test('every skill carries the same "Write for the human (docs/14)" block', () => {
  const all = real();
  const blocks = all.map(([name, text]) => [name, humanBlock(text)] as const);
  const expected = blocks.find(([name]) => name === 'requirement-analyzer')?.[1] ?? '';
  assert.match(expected, /^### Write for the human \(docs\/14\)\n/);
  assert.ok(expected.split('\n').length <= 25, 'block is at most 25 lines');
  for (const [name, block] of blocks) assert.equal(block, expected, name);
});

test('round trip: a CRLF copy keeps CRLF', () => {
  const lf = (real()[0]?.[1] ?? '').replace(/\r\n/g, '\n');
  const crlf = lf.replace(/\n/g, '\r\n');
  assert.equal(parseSkill(crlf).eol, '\r\n');
  assert.equal(parseSkill(lf).eol, '\n');
  assert.equal(buildSkill(parseSkill(crlf)), crlf);
  assert.equal(buildSkill(parseSkill(lf)), lf);
});

test('parse: fenced "# " / "## " lines are body text, locked section is flagged', () => {
  const p = parseSkill(TEXT);
  assert.equal(p.description, 'Old one');
  assert.equal(p.title, '# demo');
  assert.equal(p.preamble, 'Preamble here.');
  assert.deepEqual(p.sections.map((s) => [s.heading, s.locked]), [['## Input', false], ['## Rules', false], ['## Report status (Work Monitor)', true]]);
  assert.equal(p.sections[1]?.body, '```md\n## not a heading\n```\nA rule.');
});

test('parse: a JSON-quoted description is unquoted', () => {
  const p = parseSkill(TEXT.replace('description: Old one', 'description: "a: b"'));
  assert.equal(p.description, 'a: b');
});

test('parse: text without frontmatter or title throws in Vietnamese', () => {
  assert.throws(() => parseSkill('# x\n'), /frontmatter/);
  assert.throws(() => parseSkill('---\nname: x\n---\n\nno title\n'), /Thiếu tiêu đề/);
});

test('applyEdits: changes description (quoted when it needs it) and a body, and parses back', () => {
  const out = applyEdits(TEXT, edits(TEXT, { description: 'Use when: a fix is needed', sections: [{ heading: '## Input', body: 'New input.' }, { heading: '## Rules', body: 'Other rule.' }, { heading: '## Report status (Work Monitor)', body: 'x' }] }));
  assert.match(out, /^description: ".*"$/m);
  const p = parseSkill(out);
  assert.equal(p.description, 'Use when: a fix is needed');
  assert.equal(p.sections[0]?.body, 'New input.');
  assert.equal(p.sections[1]?.body, 'Other rule.');
});

test('applyEdits: a locked section keeps the file body whatever is sent', () => {
  const out = applyEdits(TEXT, edits(TEXT, { sections: [{ heading: '## Input', body: 'a' }, { heading: '## Rules', body: 'b' }, { heading: '## Report status (Work Monitor)', body: 'HACKED' }] }));
  assert.match(out, /Locked body\.\n$/);
  assert.doesNotMatch(out, /HACKED/);
});

test('applyEdits: a "## " line inside a fenced block of a body is accepted', () => {
  const body = 'Code:\n```\n## inside fence\n```\nafter';
  const out = applyEdits(TEXT, edits(TEXT, { sections: [{ heading: '## Input', body }, { heading: '## Rules', body: 'b' }, { heading: '## Report status (Work Monitor)', body: '' }] }));
  assert.equal(parseSkill(out).sections[0]?.body, body);
});

test('applyEdits: rejects a stale version with code 409', () => {
  assert.throws(() => applyEdits(TEXT, { ...edits(TEXT), version: 'stale' }), { code: 409, message: /File đã đổi/ });
});

test('applyEdits: rejects renamed, missing or reordered headings', () => {
  const base = edits(TEXT);
  const renamed = { ...base, sections: [{ heading: '## Inputs', body: 'a' }, base.sections[1], base.sections[2]] };
  assert.throws(() => applyEdits(TEXT, renamed), /Không được đổi \/ thêm \/ xoá mục/);
  assert.throws(() => applyEdits(TEXT, { ...base, sections: base.sections.slice(1) }), /Không được đổi/);
  assert.throws(() => applyEdits(TEXT, { ...base, sections: [base.sections[1], base.sections[0], base.sections[2]] }), /Không được đổi/);
});

test('applyEdits: rejects a "## " line outside a fence, naming the section', () => {
  const base = edits(TEXT);
  assert.throws(() => applyEdits(TEXT, { ...base, sections: [{ heading: '## Input', body: 'a\n## x' }, base.sections[1], base.sections[2]] }), /Input.*"## "/);
  assert.throws(() => applyEdits(TEXT, { ...base, preamble: '# top' }), /Lời dặn chung/);
});

test('applyEdits: rejects an unbalanced fence', () => {
  const base = edits(TEXT);
  assert.throws(() => applyEdits(TEXT, { ...base, sections: [{ heading: '## Input', body: '```\nopen' }, base.sections[1], base.sections[2]] }), /chưa đóng/);
});

test('applyEdits: rejects a multi-line or empty description and an oversized body', () => {
  const base = edits(TEXT);
  assert.throws(() => applyEdits(TEXT, { ...base, description: 'one\ntwo' }), /một dòng/);
  assert.throws(() => applyEdits(TEXT, { ...base, description: '   ' }), /1 đến 1024/);
  const long = { ...base, sections: [{ heading: '## Input', body: 'x'.repeat(20001) }, base.sections[1], base.sections[2]] };
  assert.throws(() => applyEdits(TEXT, long), /dài quá 20000/);
});
