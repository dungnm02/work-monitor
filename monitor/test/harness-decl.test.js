'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readDeclarations, declSummary, declPath } = require('../lib/harness-decl');

const tempFile = (text) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-decl-'));
  const file = path.join(dir, 'harnesses.json');
  fs.writeFileSync(file, text);
  return file;
};

test('valid declaration round trips through the file and the summary', () => {
  const good = { checkedAt: '2026-11-29', edit: 'allow', shell: 'ask', verify: 'deny', mcp: 'unknown', note: 'seen in config' };
  const file = tempFile(JSON.stringify({ opencode: good }));
  assert.deepEqual(readDeclarations(file), { opencode: good });
  assert.equal(declSummary(good), 'khai báo 2026-11-29: edit allow · shell ask · verify deny · mcp unknown · seen in config');
});

test('bad values are dropped: shell yes, checkedAt today, unknown harness, long note cut to 200', () => {
  const file = tempFile(JSON.stringify({
    opencode: { checkedAt: 'today', shell: 'yes', edit: 'allow', note: 'n'.repeat(500) },
    cursor: { edit: 'allow' },
    codex: { checkedAt: '2026-11-29', shell: 'yes' },
  }));
  const d = readDeclarations(file);
  assert.equal(d.cursor, undefined);
  assert.deepEqual(d.opencode, { edit: 'allow', note: 'n'.repeat(200) });
  assert.equal(d.codex, undefined); // nothing valid left, so the harness is dropped
});

test('corrupt JSON, missing file and non-object JSON read as {}', () => {
  assert.deepEqual(readDeclarations(tempFile('{ not json')), {});
  assert.deepEqual(readDeclarations(path.join(os.tmpdir(), 'wm-decl-missing', 'nope.json')), {});
  assert.deepEqual(readDeclarations(tempFile('[1,2]')), {});
});

test('declPath: env override, else ~/.work-monitor/harnesses.json', () => {
  assert.equal(declPath({ WORK_MONITOR_HARNESSES: '/x/h.json' }), '/x/h.json');
  assert.equal(declPath({}), path.join(os.homedir(), '.work-monitor', 'harnesses.json'));
});

test('declSummary without checkedAt or permission fields keeps the text short', () => {
  assert.equal(declSummary({ shell: 'allow' }), 'khai báo: shell allow');
  assert.equal(declSummary({ checkedAt: '2026-11-29', note: 'x' }), 'khai báo 2026-11-29 · x');
});
