// Markdown -> HTML for the board's doc viewer. Self-contained: server.js injects its source into index.html.
// Safe by construction: every text run is HTML-escaped before any markup is added; links allow only http(s).
// shortcut: subset only (headings, lists one level deep, tables, code, quotes, inline marks), switch to a vendored parser if docs need more.
export function mdToHtml(src: string): string {
  const entity: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s: string) => String(s).replace(/[&<>"']/g, (ch) => entity[ch] ?? ch);
  const inline = (s: string) => esc(s).split(/(`[^`]+`)/).map((part, i) => {
    if (i % 2) return `<code>${part.slice(1, -1)}</code>`;
    return part
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/(^|\W)_(?!\s)(.+?)_(?!\w)/g, '$1<em>$2</em>');
  }).join('');
  const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const at = (i: number) => lines[i] ?? '';
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = at(i);
    let m: RegExpExecArray | null;
    if (/^\s*```/.test(line)) {
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(at(i)); i++) code.push(at(i));
      i++;
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
    } else if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line))) {
      const [, hashes = '', heading = ''] = m;
      out.push(`<h${hashes.length}>${inline(heading)}</h${hashes.length}>`); i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>'); i++;
    } else if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(at(i + 1))) {
      const head = cells(line).map((c) => `<th>${inline(c)}</th>`).join('');
      const body: string[] = [];
      for (i += 2; i < lines.length && /^\s*\|/.test(at(i)); i++) body.push(`<tr>${cells(at(i)).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`);
      out.push(`<table><thead><tr>${head}</tr></thead><tbody>${body.join('')}</tbody></table>`);
    } else if (/^\s*>/.test(line)) {
      const q: string[] = [];
      for (; i < lines.length && /^\s*>/.test(at(i)); i++) q.push(at(i).replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${mdToHtml(q.join('\n'))}</blockquote>`);
    } else if ((m = /^\s*([-*+]|\d+[.)])\s+/.exec(line))) {
      const tag = /\d/.test(m[1] ?? '') ? 'ol' : 'ul';
      const items: string[] = [];
      for (; i < lines.length && at(i).trim(); i++) {
        const it = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(at(i));
        if (it) items.push(it[1] ?? '');
        else items[items.length - 1] += ' ' + at(i).trim(); // wrapped continuation line
      }
      out.push(`<${tag}>${items.map((t) => {
        const box = /^\[([ xX])\]\s+(.*)$/.exec(t);
        return box ? `<li><input type="checkbox" disabled${box[1] === ' ' ? '' : ' checked'}> ${inline(box[2] ?? '')}</li>` : `<li>${inline(t)}</li>`;
      }).join('')}</${tag}>`);
    } else if (!line.trim()) {
      i++;
    } else {
      const p: string[] = [];
      for (; i < lines.length && at(i).trim() && !/^(#{1,6}\s|\s*```|\s*>|\s*([-*+]|\d+[.)])\s+|\s*\|)/.test(at(i)); i++) p.push(at(i).trim());
      if (!p.length) p.push(at(i++).trim()); // a line no block rule took (e.g. a lone "|")
      out.push(`<p>${inline(p.join(' '))}</p>`);
    }
  }
  return out.join('\n');
}
