'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mdToHtml } = require('../lib/markdown');

test('mdToHtml: blocks', () => {
  const html = mdToHtml('# Title\n\nSome **bold** and *it* text\nwrapped.\n\n- [x] done\n- [ ] todo\n\n1. one\n2. two\n\n```js\nconst a = 1 < 2;\n```\n\n> quote\n\n---\n| A | B |\n|---|:-:|\n| `x` | y |');
  assert.match(html, /<h1>Title<\/h1>/);
  assert.match(html, /<p>Some <strong>bold<\/strong> and <em>it<\/em> text wrapped\.<\/p>/);
  assert.match(html, /<ul><li><input type="checkbox" disabled checked> done<\/li><li><input type="checkbox" disabled> todo<\/li><\/ul>/);
  assert.match(html, /<ol><li>one<\/li><li>two<\/li><\/ol>/);
  assert.match(html, /<pre><code>const a = 1 &lt; 2;<\/code><\/pre>/);
  assert.match(html, /<blockquote><p>quote<\/p><\/blockquote>/);
  assert.match(html, /<hr>/);
  assert.match(html, /<table><thead><tr><th>A<\/th><th>B<\/th><\/tr><\/thead><tbody><tr><td><code>x<\/code><\/td><td>y<\/td><\/tr><\/tbody><\/table>/);
});

test('mdToHtml: file text never becomes markup', () => {
  const html = mdToHtml('<script>alert(1)</script>\n\n[x](javascript:alert(1)) [ok](https://a.b/c?d=1&e="2")\n\n`<b>` **<img src=x onerror=alert(1)>**');
  assert.doesNotMatch(html, /<script|<img|<b>|href="javascript/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<a href="https:\/\/a\.b\/c\?d=1&amp;e=&quot;2&quot;" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.match(html, /<code>&lt;b&gt;<\/code>/);
});

test('mdToHtml: snake_case and code are left alone', () => {
  assert.equal(mdToHtml('use snake_case_name and `a*b*c`'), '<p>use snake_case_name and <code>a*b*c</code></p>');
});
