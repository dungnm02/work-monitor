'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readEvents } = require('../lib/events.js');

function tmpFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wm-events-')), 'events.jsonl');
}

// Counts the bytes each fs.readSync call of readEvents pulls from the file.
function countReadBytes(t) {
  const bytes = [];
  const original = fs.readSync;
  t.mock.method(fs, 'readSync', (...args) => {
    const n = original(...args);
    bytes.push(n);
    return n;
  });
  return bytes;
}

test('readEvents: returns [] for a missing file', () => {
  assert.deepEqual(readEvents(tmpFile()), []);
});

test('readEvents: a later append reads only the new bytes', (t) => {
  const file = tmpFile();
  fs.writeFileSync(file, '{"event":"a"}\n');
  assert.deepEqual(readEvents(file).map((e) => e.event), ['a']);

  const bytes = countReadBytes(t);
  fs.appendFileSync(file, '{"event":"b"}\n');
  assert.deepEqual(readEvents(file).map((e) => e.event), ['a', 'b']);
  assert.deepEqual(bytes, [Buffer.byteLength('{"event":"b"}\n')]);
});

test('readEvents: no new bytes means no read at all', (t) => {
  const file = tmpFile();
  fs.writeFileSync(file, '{"event":"a"}\n');
  readEvents(file);
  const bytes = countReadBytes(t);
  assert.deepEqual(readEvents(file).map((e) => e.event), ['a']);
  assert.deepEqual(bytes, []);
});

test('readEvents: returns a fresh array each call', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{"event":"a"}\n');
  const first = readEvents(file);
  first.pop();
  assert.deepEqual(readEvents(file).map((e) => e.event), ['a']);
});

test('readEvents: a partial last line waits for its newline', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{"event":"a"}\n{"event":');
  assert.deepEqual(readEvents(file).map((e) => e.event), ['a']);

  fs.appendFileSync(file, '"b"}\n');
  assert.deepEqual(readEvents(file).map((e) => e.event), ['a', 'b']);
});

test('readEvents: truncated file restarts from 0', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{"event":"a"}\n{"event":"b"}\n');
  assert.deepEqual(readEvents(file).map((e) => e.event), ['a', 'b']);

  fs.writeFileSync(file, '{"event":"c"}\n');
  assert.deepEqual(readEvents(file).map((e) => e.event), ['c']);
});

test('readEvents: a deleted file gives [] and a re-created one is read from 0', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{"event":"a"}\n');
  assert.deepEqual(readEvents(file).map((e) => e.event), ['a']);

  fs.rmSync(file);
  assert.deepEqual(readEvents(file), []);

  fs.writeFileSync(file, '{"event":"z"}\n');
  assert.deepEqual(readEvents(file).map((e) => e.event), ['z']);
});

test('readEvents: a multi-byte character split across two appends decodes intact', () => {
  const file = tmpFile();
  const line = Buffer.from('{"event":"x","task":"đ"}\n', 'utf8');
  // Cut inside the two-byte sequence of 'đ'.
  const cut = line.indexOf(Buffer.from('đ', 'utf8')) + 1;
  fs.writeFileSync(file, line.subarray(0, cut));
  assert.deepEqual(readEvents(file), []);

  fs.appendFileSync(file, line.subarray(cut));
  assert.deepEqual(readEvents(file), [{ event: 'x', task: 'đ' }]);
});

test('readEvents: a corrupt line is skipped and the rest kept', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{"event":"a"}\nnot json\n\n{"event":"b"}\n');
  assert.deepEqual(readEvents(file).map((e) => e.event), ['a', 'b']);
});
