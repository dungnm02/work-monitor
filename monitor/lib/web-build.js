// @ts-check
// Is the new board's build (monitor/web/dist) there, and is it older than its sources? Plain Node, no dependencies.
// Used by server.js (startup build) and doctor.js (Web build check). Stays JS: doctor.js requires it directly.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

/**
 * @typedef {{ distIndex: string, srcDirs: string[], nodeModules: string }} BuildInputs
 * @typedef {'missing' | 'no-deps' | 'stale' | 'ok'} BuildStatus
 */

// Inputs of the build: the built page, the sources it is made from, and the dependencies needed to build it.
/**
 * @param {string} [root]
 * @returns {BuildInputs}
 */
function webBuildInputs(root = ROOT) {
  return {
    distIndex: path.join(root, 'monitor', 'web', 'dist', 'index.html'),
    srcDirs: [path.join(root, 'monitor', 'web', 'app', 'src'), path.join(root, 'monitor', 'web', 'app', 'index.html'), path.join(root, 'monitor', 'shared', 'src')],
    nodeModules: path.join(root, 'node_modules'),
  };
}

// Newest mtime (ms) under a source path: a file, or a directory walked recursively. -Infinity when nothing is there.
/**
 * @param {string} p
 * @param {typeof fs} fsLike
 * @returns {number}
 */
function newestMtime(p, fsLike) {
  /** @type {import('fs').Stats} */
  let st;
  try { st = fsLike.statSync(p); } catch { return -Infinity; }
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = -Infinity;
  for (const name of fsLike.readdirSync(p)) newest = Math.max(newest, newestMtime(path.join(p, name), fsLike));
  return newest;
}

// 'missing': no build and dependencies exist (run the build). 'no-deps': no build and no node_modules (cannot build).
// 'stale': the build is older than a source. 'ok': the build is there and fresh.
// A stale build still counts as stale without node_modules: the board runs it anyway, and the message says to rebuild.
/**
 * @param {BuildInputs} inputs
 * @param {typeof fs} [fsLike]
 * @returns {BuildStatus}
 */
function webBuildStatus({ distIndex, srcDirs, nodeModules }, fsLike = fs) {
  if (!fsLike.existsSync(distIndex)) return fsLike.existsSync(nodeModules) ? 'missing' : 'no-deps';
  const built = fsLike.statSync(distIndex).mtimeMs;
  const newest = Math.max(-Infinity, ...srcDirs.map((p) => newestMtime(p, fsLike)));
  return newest > built ? 'stale' : 'ok';
}

module.exports = { webBuildStatus, webBuildInputs, ROOT };
