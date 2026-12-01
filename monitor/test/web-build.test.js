'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { webBuildStatus } = require('../lib/web-build');

// A fake repo: dist/index.html, app/src (recursive), app/index.html, shared/src, node_modules (optional).
function fixture({ dist = true, deps = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-webbuild-'));
  const p = (...parts) => path.join(root, ...parts);
  fs.mkdirSync(p('web', 'app', 'src', 'board'), { recursive: true });
  fs.mkdirSync(p('shared', 'src'), { recursive: true });
  fs.writeFileSync(p('web', 'app', 'index.html'), 'app');
  fs.writeFileSync(p('web', 'app', 'src', 'board', 'card.tsx'), 'card');
  fs.writeFileSync(p('shared', 'src', 'state.ts'), 'state');
  if (deps) fs.mkdirSync(p('node_modules'));
  if (dist) {
    fs.mkdirSync(p('web', 'dist'), { recursive: true });
    fs.writeFileSync(p('web', 'dist', 'index.html'), 'built');
  }
  const at = (ms) => new Date(ms);
  // Sources at t=1000 s, build at t=2000 s: a fresh build by default.
  const setAll = (files, t) => files.forEach((f) => fs.utimesSync(f, at(t), at(t)));
  setAll([p('web', 'app', 'index.html'), p('web', 'app', 'src', 'board', 'card.tsx'), p('shared', 'src', 'state.ts')], 1000_000);
  if (dist) fs.utimesSync(p('web', 'dist', 'index.html'), at(2000_000), at(2000_000));
  return { root, p, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function inputs(f) {
  return { distIndex: f.p('web', 'dist', 'index.html'), srcDirs: [f.p('web', 'app', 'src'), f.p('web', 'app', 'index.html'), f.p('shared', 'src')], nodeModules: f.p('node_modules') };
}

test('webBuildStatus: fresh build with dependencies -> ok', () => {
  const f = fixture();
  try { assert.equal(webBuildStatus(inputs(f)), 'ok'); } finally { f.cleanup(); }
});

test('webBuildStatus: no dist and node_modules present -> missing', () => {
  const f = fixture({ dist: false });
  try { assert.equal(webBuildStatus(inputs(f)), 'missing'); } finally { f.cleanup(); }
});

test('webBuildStatus: no dist and no node_modules -> no-deps (no build can run)', () => {
  const f = fixture({ dist: false, deps: false });
  try { assert.equal(webBuildStatus(inputs(f)), 'no-deps'); } finally { f.cleanup(); }
});

test('webBuildStatus: a source file newer than the build -> stale', () => {
  const f = fixture();
  try {
    fs.utimesSync(f.p('web', 'app', 'src', 'board', 'card.tsx'), new Date(3000_000), new Date(3000_000));
    assert.equal(webBuildStatus(inputs(f)), 'stale');
  } finally { f.cleanup(); }
});

test('webBuildStatus: app/index.html and shared/src count as sources', () => {
  const f = fixture();
  try {
    fs.utimesSync(f.p('web', 'app', 'index.html'), new Date(3000_000), new Date(3000_000));
    assert.equal(webBuildStatus(inputs(f)), 'stale');
  } finally { f.cleanup(); }
  const g = fixture();
  try {
    fs.utimesSync(g.p('shared', 'src', 'state.ts'), new Date(3000_000), new Date(3000_000));
    assert.equal(webBuildStatus(inputs(g)), 'stale');
  } finally { g.cleanup(); }
});

test('webBuildStatus: stale build with no node_modules -> stale (the board still runs, doctor warns)', () => {
  const f = fixture({ deps: false });
  try {
    fs.utimesSync(f.p('web', 'app', 'src', 'board', 'card.tsx'), new Date(3000_000), new Date(3000_000));
    assert.equal(webBuildStatus(inputs(f)), 'stale');
  } finally { f.cleanup(); }
});

test('webBuildStatus: build present, no node_modules, fresh -> ok', () => {
  const f = fixture({ deps: false });
  try { assert.equal(webBuildStatus(inputs(f)), 'ok'); } finally { f.cleanup(); }
});

test('webBuildStatus: a file deep in app/src is found (recursive walk)', () => {
  const f = fixture();
  try {
    fs.mkdirSync(f.p('web', 'app', 'src', 'a', 'b'), { recursive: true });
    const deep = f.p('web', 'app', 'src', 'a', 'b', 'x.ts');
    fs.writeFileSync(deep, 'x');
    fs.utimesSync(deep, new Date(3000_000), new Date(3000_000));
    assert.equal(webBuildStatus(inputs(f)), 'stale');
  } finally { f.cleanup(); }
});
