'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Parses (never runs) every inline <script> the way the browser splits them. Returns the count checked.
function checkPage(html) {
  // A stray </script> in a string or comment ends the script early, leaving an extra closing tag.
  const opens = (html.match(/<script\b/gi) || []).length;
  const closes = (html.match(/<\/script/gi) || []).length;
  if (opens !== closes) throw new Error(`${opens} <script> vs ${closes} </script>: a </script> inside a script ends it early`);
  let i = 0;
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script/gi)) {
    if (/\bsrc\s*=/i.test(m[1])) continue;
    new vm.Script(m[2], { filename: 'index.html#script' + i++ }); // compiles only; SyntaxError propagates
  }
  if (i === 0) throw new Error('no inline <script> found');
  return i;
}

test('board page: inline script parses and has no early </script>', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'legacy', 'index.html'), 'utf8');
  assert.ok(checkPage(html) >= 1);
});

test('checkPage: catches broken scripts', () => {
  assert.throws(() => checkPage('<script>const a = ;</script>'), SyntaxError);
  assert.throws(() => checkPage('<script>const s = "</script>";</script>'));
  assert.throws(() => checkPage('<script>// </script>\nconst a = 1;</script>'));
  assert.throws(() => checkPage('<script>const s = "</SCRIPT>";</script>'));
  assert.throws(() => checkPage('<p>no script</p>'));
  assert.doesNotThrow(() => checkPage('<script>const a = 1;</script>'));
  assert.equal(checkPage('<script src="a.js"></script><script>1</script>'), 1, 'external scripts are skipped');
});

test('diff2html (vendored): escapes file text and names, parses worktreeDiff untracked files (WM-25)', () => {
  const D = require('../web/vendor/diff2html.min.js');
  const html = D.html('diff --git a/x"><img b/x"><img\n--- a/x"><img\n+++ b/x"><img\n@@ -1 +1 @@\n-<img src=x onerror=alert(1)>\n+<script>a</script>', { outputFormat: 'side-by-side', drawFileList: true });
  assert.doesNotMatch(html, /<img|<script/);
  const [f, bin] = D.parse('diff --git a/n.js b/n.js\nnew file mode 100644 (untracked)\n--- /dev/null\n+++ b/n.js\n@@ -0,0 +1,2 @@\n+a\n+b\ndiff --git a/i.bin b/i.bin\nnew file mode 100644 (untracked)\nBinary files /dev/null and b/i.bin differ (binary or large file, not shown)');
  assert.deepEqual([f.newName, f.isNew, f.addedLines], ['n.js', true, 2]);
  assert.deepEqual([bin.newName, bin.isBinary], ['i.bin', true]);
});

test('agents dialog: header button, dialog and POST route are in the page (⚙ Agents)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'legacy', 'index.html'), 'utf8');
  assert.match(html, /<button id="agentsBtn"/);
  assert.match(html, /<dialog id="agentsDlg"/);
  assert.match(html, /post\('\/api\/agents'/, 'the dialog posts to the route');
});

test('skill editor: dialog, edit button and routes are in the page (✎ Sửa skill)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'legacy', 'index.html'), 'utf8');
  assert.match(html, /<dialog id="skillDlg"/);
  assert.match(html, /data-edit="\$\{esc\(a\.name\)\}"/, 'every agent row has the edit button');
  assert.match(html, /fetch\(`\/api\/skill\?name=/, 'the dialog reads the route');
  assert.match(html, /post\('\/api\/skill'/, 'the dialog posts to the route');
});
