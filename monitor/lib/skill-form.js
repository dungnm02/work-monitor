// Skill form: parse .agents/skills/<name>/SKILL.md into editable parts and rebuild it without losing the structure.
'use strict';
const crypto = require('crypto');

const LOCKED_HEADING = /^## Report status/;
const FENCE = /^\s*```/;
const MAX_BODY = 20000;

// Drops blank lines at both ends, keeps the inner text as it is.
const clean = (s) => s.replace(/^\n+/, '').replace(/\n+$/, '');

function parseSkill(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] !== '---') throw new Error('Thiếu frontmatter (---) ở đầu SKILL.md');
  const fmEnd = lines.indexOf('---', 1);
  if (fmEnd < 0) throw new Error('Frontmatter SKILL.md chưa đóng (---)');
  const frontmatter = lines.slice(1, fmEnd);

  let titleIdx = -1;
  const marks = [];
  let fenced = false;
  for (let i = fmEnd + 1; i < lines.length; i++) {
    const l = lines[i];
    if (FENCE.test(l)) { fenced = !fenced; continue; }
    if (fenced) continue;
    if (titleIdx < 0 && l.startsWith('# ')) titleIdx = i;
    else if (titleIdx >= 0 && l.startsWith('## ')) marks.push(i);
  }
  if (titleIdx < 0) throw new Error('Thiếu tiêu đề "# <tên>" trong SKILL.md');
  if (lines.slice(fmEnd + 1, titleIdx).some((l) => l.trim())) throw new Error('Tiêu đề "# " phải nằm ngay sau frontmatter');

  const descRaw = frontmatter.map((l) => /^description:\s*(.*)$/.exec(l)).find(Boolean);
  let description = descRaw ? descRaw[1].trim() : '';
  if (description.startsWith('"')) description = JSON.parse(description);

  const first = marks.length ? marks[0] : lines.length;
  const sections = marks.map((m, k) => {
    const end = k + 1 < marks.length ? marks[k + 1] : lines.length;
    const heading = lines[m];
    return { heading, body: clean(lines.slice(m + 1, end).join('\n')), locked: LOCKED_HEADING.test(heading) };
  });

  return {
    eol,
    frontmatter,
    description,
    title: lines[titleIdx],
    preamble: clean(lines.slice(titleIdx + 1, first).join('\n')),
    sections,
    version: crypto.createHash('sha1').update(text).digest('hex'),
  };
}

// Plain YAML scalar when safe; otherwise a JSON string (YAML accepts it), so ': ' or '#' cannot break the frontmatter.
function descLine(d) {
  const plain = d && !d.includes(': ') && !d.includes(' #') && !d.endsWith(':') && !/^["'[\]{}>|*&!%@`,#?\- ]/.test(d);
  return `description: ${plain ? d : JSON.stringify(d)}`;
}

function buildSkill(p) {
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
function applyEdits(text, edits) {
  const p = parseSkill(text);
  const e = edits || {};
  if (e.version !== p.version) {
    const err = new Error('File đã đổi từ lúc mở form — mở lại để xem bản mới');
    err.code = 409;
    throw err;
  }

  const description = typeof e.description === 'string' ? e.description.trim() : '';
  if (!description || description.length > 1024 || /[\r\n]/.test(description)) throw new Error('Mô tả phải từ 1 đến 1024 ký tự, một dòng');

  const body = (s, label) => {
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
  const incoming = Array.isArray(e.sections) ? e.sections : [];
  if (incoming.length !== p.sections.length || p.sections.some((s, i) => !incoming[i] || incoming[i].heading !== s.heading)) {
    throw new Error('Không được đổi / thêm / xoá mục');
  }
  const sections = p.sections.map((s, i) => ({
    heading: s.heading,
    body: s.locked ? s.body : body(incoming[i].body ?? '', s.heading),
    locked: s.locked,
  }));

  return buildSkill({ ...p, description, preamble, sections });
}

module.exports = { parseSkill, buildSkill, descLine, applyEdits };
