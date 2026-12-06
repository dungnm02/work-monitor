// Skill form: parse .agents/skills/<name>/SKILL.md into editable parts and rebuild it without losing the structure.
import { createHash } from 'node:crypto';

const LOCKED_HEADING = /^## Report status/;
const FENCE = /^\s*```/;
const MAX_BODY = 20000;

export interface SkillSection {
  heading: string;
  body: string;
  locked: boolean;
}

export interface ParsedSkill {
  eol: string;
  frontmatter: string[];
  description: string;
  title: string;
  preamble: string;
  sections: SkillSection[];
  version: string;
}

// Form input from the browser (JSON): every field is checked before use.
export interface SkillEdits {
  version?: unknown;
  description?: unknown;
  preamble?: unknown;
  sections?: unknown;
}

// Drops blank lines at both ends, keeps the inner text as it is.
const clean = (s: string) => s.replace(/^\n+/, '').replace(/\n+$/, '');

export function parseSkill(text: string): ParsedSkill {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] !== '---') throw new Error('Thiếu frontmatter (---) ở đầu SKILL.md');
  const fmEnd = lines.indexOf('---', 1);
  if (fmEnd < 0) throw new Error('Frontmatter SKILL.md chưa đóng (---)');
  const frontmatter = lines.slice(1, fmEnd);

  let titleIdx = -1;
  const marks: number[] = [];
  let fenced = false;
  for (let i = fmEnd + 1; i < lines.length; i++) {
    const l = lines[i] ?? '';
    if (FENCE.test(l)) { fenced = !fenced; continue; }
    if (fenced) continue;
    if (titleIdx < 0 && l.startsWith('# ')) titleIdx = i;
    else if (titleIdx >= 0 && l.startsWith('## ')) marks.push(i);
  }
  if (titleIdx < 0) throw new Error('Thiếu tiêu đề "# <tên>" trong SKILL.md');
  if (lines.slice(fmEnd + 1, titleIdx).some((l) => l.trim())) throw new Error('Tiêu đề "# " phải nằm ngay sau frontmatter');

  const descRaw = frontmatter.map((l) => /^description:\s*(.*)$/.exec(l)).find((m): m is RegExpExecArray => m !== null);
  let description = (descRaw?.[1] ?? '').trim();
  if (description.startsWith('"')) description = JSON.parse(description) as string;

  const first = marks[0] ?? lines.length;
  const sections = marks.map((m, k): SkillSection => {
    const end = marks[k + 1] ?? lines.length;
    const heading = lines[m] ?? '';
    return { heading, body: clean(lines.slice(m + 1, end).join('\n')), locked: LOCKED_HEADING.test(heading) };
  });

  return {
    eol,
    frontmatter,
    description,
    title: lines[titleIdx] ?? '',
    preamble: clean(lines.slice(titleIdx + 1, first).join('\n')),
    sections,
    version: createHash('sha1').update(text).digest('hex'),
  };
}

// Plain YAML scalar when safe; otherwise a JSON string (YAML accepts it), so ': ' or '#' cannot break the frontmatter.
export function descLine(d: string): string {
  const plain = d && !d.includes(': ') && !d.includes(' #') && !d.endsWith(':') && !/^["'[\]{}>|*&!%@`,#?\- ]/.test(d);
  return `description: ${plain ? d : JSON.stringify(d)}`;
}

export function buildSkill(p: ParsedSkill): string {
  const fm = [...p.frontmatter];
  const i = fm.findIndex((l) => /^description:/.test(l));
  if (i >= 0) fm[i] = descLine(p.description);
  else fm.unshift(descLine(p.description));

  const out = ['---', ...fm, '---', '', p.title, ''];
  if (p.preamble) out.push(p.preamble, '');
  for (const s of p.sections) {
    out.push(s.heading);
    if (s.body) out.push(s.body);
    out.push('');
  }
  const text = out.join('\n').replace(/\n+$/, '') + '\n';
  return text.replace(/\n/g, p.eol);
}

// Fails with code 409 when the file changed since the form was opened; other failures are plain 400s.
export function applyEdits(text: string, edits?: SkillEdits): string {
  const p = parseSkill(text);
  const e = edits || {};
  if (e.version !== p.version) {
    throw Object.assign(new Error('File đã đổi từ lúc mở form — mở lại để xem bản mới'), { code: 409 });
  }

  const description = typeof e.description === 'string' ? e.description.trim() : '';
  if (!description || description.length > 1024 || /[\r\n]/.test(description)) throw new Error('Mô tả phải từ 1 đến 1024 ký tự, một dòng');

  const body = (s: unknown, label: string): string => {
    if (typeof s !== 'string') throw new Error(`${label}: nội dung không hợp lệ`);
    if (s.length > MAX_BODY) throw new Error(`${label}: dài quá ${MAX_BODY} ký tự`);
    const t = clean(s.replace(/\r\n/g, '\n'));
    let fenced = false;
    for (const l of t.split('\n')) {
      if (FENCE.test(l)) { fenced = !fenced; continue; }
      if (!fenced && /^#{1,2} /.test(l)) throw new Error(`${label}: không được có dòng bắt đầu bằng "# " hoặc "## " ngoài khối code`);
    }
    if (fenced) throw new Error(`${label}: khối code \`\`\` chưa đóng`);
    return t;
  };

  const preamble = body(e.preamble ?? '', 'Lời dặn chung');
  const incoming: Array<{ heading?: unknown; body?: unknown } | null | undefined> = Array.isArray(e.sections) ? e.sections : [];
  const sameHeadings = p.sections.every((s, i) => incoming[i]?.heading === s.heading);
  if (incoming.length !== p.sections.length || !sameHeadings) {
    throw new Error('Không được đổi / thêm / xoá mục');
  }
  const sections = p.sections.map((s, i) => ({
    heading: s.heading,
    body: s.locked ? s.body : body(incoming[i]?.body ?? '', s.heading),
    locked: s.locked,
  }));

  return buildSkill({ ...p, description, preamble, sections });
}
