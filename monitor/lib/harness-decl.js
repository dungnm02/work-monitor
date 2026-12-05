// @ts-check
// Permission declarations for harnesses the board cannot scope (adapter permissions.scoped === false).
// The setup agent reads the harness's own config and writes what it saw to a file the board reads. Read only here.
// Shape and setup: monitor/AGENT-SETUP.md step 5b; board warning: docs/07 ("Harness board không giới hạn được quyền").
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { harnessNames } = require('./harnesses');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALUES = ['allow', 'ask', 'deny', 'unknown'];
/** @typedef {'edit' | 'shell' | 'verify' | 'mcp'} DeclField */
/** @type {DeclField[]} */
const FIELDS = ['edit', 'shell', 'verify', 'mcp'];
const NOTE_MAX = 200;

/** @param {NodeJS.ProcessEnv} [env] */
function declPath(env = process.env) {
  return env.WORK_MONITOR_HARNESSES || path.join(os.homedir(), '.work-monitor', 'harnesses.json');
}

/**
 * @typedef {{ checkedAt?: string, edit?: string, shell?: string, verify?: string, mcp?: string, note?: string }} HarnessDecl
 */

// Invalid or missing fields are dropped one by one; a harness with nothing valid left is dropped. Never throws.
/**
 * @param {string} file
 * @returns {Record<string, HarnessDecl>}
 */
function readDeclarations(file) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  /** @type {Record<string, HarnessDecl>} */
  const out = {};
  for (const name of harnessNames()) {
    const e = raw[name];
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    /** @type {HarnessDecl} */
    const d = {};
    if (typeof e.checkedAt === 'string' && DATE_RE.test(e.checkedAt)) d.checkedAt = e.checkedAt;
    for (const f of FIELDS) if (VALUES.includes(e[f])) d[f] = e[f];
    if (typeof e.note === 'string' && e.note.trim()) d.note = e.note.trim().slice(0, NOTE_MAX);
    if (FIELDS.some((f) => d[f])) out[name] = d; // a date or note alone says nothing about permissions
  }
  return out;
}

// Short Vietnamese line for the board, e.g. "khai báo 2026-11-29: edit allow · shell ask · verify deny · mcp unknown · <note>".
/**
 * @param {HarnessDecl} d
 * @returns {string}
 */
function declSummary(d) {
  const head = d.checkedAt ? `khai báo ${d.checkedAt}` : 'khai báo';
  const body = FIELDS.filter((f) => d[f]).map((f) => `${f} ${d[f]}`).join(' · ');
  let s = body ? `${head}: ${body}` : head;
  if (d.note) s += ` · ${d.note}`;
  return s;
}

module.exports = { declPath, readDeclarations, declSummary };
