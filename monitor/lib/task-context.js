// Task context cache: the Jira description, comments and linked Confluence pages of a task, stored as markdown.
// Storage: <root>/<KEY>/{jira.md, <slug>.md..., index.json}. Design: docs/superpowers/specs/2026-12-01-task-context-cache-design.md
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// Same shape as KEY_RE in runner.js; repeated here because runner.js will require this module (a cycle would hide the export).
const KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;
const MAX_PAGE_CHARS = 500000;
const MAX_PAGES = 30;

function contextRoot(env = process.env) {
  return env.WORK_MONITOR_CONTEXT_DIR || path.join(os.homedir(), '.work-monitor', 'context');
}

function slugify(title) {
  const s = String(title || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[Đđ]/g, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60).replace(/-+$/, '');
  return s || 'trang';
}

// A page's name: its title, else its url (a page with no string title must still have a label).
const pageLabel = (p) => (typeof p.title === 'string' && p.title.trim() ? p.title : (p.url || 'Trang'));

// The page text for one page: heading, source line, then the content (cut at MAX_PAGE_CHARS) or the error.
function pageText(page) {
  const body = page.content == null
    ? `Không đọc được: ${page.error || '(không rõ lý do)'}`
    : page.content.length > MAX_PAGE_CHARS
      ? `${page.content.slice(0, MAX_PAGE_CHARS)}\n\n… (cắt bớt, trang dài ${page.content.length} ký tự)`
      : page.content;
  return [`# ${pageLabel(page)}`, page.url ? `Nguồn: ${page.url}` : '', body].filter(Boolean).join('\n\n');
}

// Comments oldest first, each under a heading of the given level ('###' for the task, '####' inside a sub-task).
function commentList(comments, level) {
  if (!comments.length) return '(không có comment)';
  const sorted = [...comments].sort((a, b) => (Date.parse(a.created) || 0) - (Date.parse(b.created) || 0));
  return sorted.map((c) => `${level} ${c.author || '(ẩn danh)'} · ${c.created || ''}\n\n${c.body || ''}`).join('\n\n');
}

// One phase sub-task: its description and comments, or the error that stopped its fetch.
function subtaskSection(s) {
  const head = `## Sub-task ${s.label} · ${s.key}`;
  if (s.error) return `${head}\n\nKhông lấy được: ${s.error}`;
  return `${head}\n\n### Description\n\n${s.description || '(không có mô tả)'}\n\n### Comments\n\n${commentList(s.comments || [], '####')}`;
}

// Data from an adapter's getContext -> [{ file, title, url, error, text }]: jira.md first, then one file per page.
function renderContext({ key, description, comments = [], pages = [], subtasks = [] }) {
  const kept = pages.slice(0, MAX_PAGES);
  const jiraSections = [
    `# ${key} — Jira`,
    `## Description\n\n${description || '(không có mô tả)'}`,
    `## Comments\n\n${commentList(comments, '###')}`,
    ...subtasks.map(subtaskSection),
  ];
  if (pages.length > MAX_PAGES) {
    jiraSections.push(`## Ghi chú\n\n- Task có ${pages.length} trang Confluence, chỉ lưu ${MAX_PAGES} trang đầu. Bỏ ${pages.length - MAX_PAGES} trang.`);
  }
  const files = [{ file: 'jira.md', title: 'Jira', url: null, error: null, text: `${jiraSections.join('\n\n')}\n` }];
  const used = new Set(['jira']);
  for (const p of kept) {
    const base = slugify(pageLabel(p));
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    files.push({ file: `${name}.md`, title: pageLabel(p), url: p.url || null, error: p.error || null, text: pageText(p) });
  }
  return files;
}

// Writes <root>/<KEY> through a temp folder and a swap: a failed write never leaves a half-written folder behind.
function writeContext(root, key, data, now = new Date()) {
  if (!KEY_RE.test(key || '')) throw new Error(`Mã task không hợp lệ: ${key}`);
  const files = renderContext({ ...data, key });
  const index = {
    fetchedAt: now.toISOString(),
    files: files.map(({ file, title, url, error }) => ({ file, title, url, error })),
  };
  fs.mkdirSync(root, { recursive: true });
  const stamp = `${process.pid}-${Date.now()}`;
  const tmp = path.join(root, `.${key}.tmp-${stamp}`);
  const old = path.join(root, `.${key}.old-${stamp}`);
  const dest = path.join(root, key);
  try {
    fs.mkdirSync(tmp);
    for (const f of files) fs.writeFileSync(path.join(tmp, f.file), f.text);
    fs.writeFileSync(path.join(tmp, 'index.json'), JSON.stringify(index, null, 2));
    const hadOld = fs.existsSync(dest);
    if (hadOld) fs.renameSync(dest, old);
    try {
      fs.renameSync(tmp, dest);
    } catch (e) {
      if (hadOld) fs.renameSync(old, dest); // put the previous copy back
      throw e;
    }
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  try { fs.rmSync(old, { recursive: true, force: true }); } catch { /* a stray .old folder is harmless */ }
  return index;
}

// index.json of a task, or null (missing folder, bad JSON, bad key).
function readIndex(root, key) {
  if (!KEY_RE.test(key || '')) return null;
  try {
    const index = JSON.parse(fs.readFileSync(path.join(root, key, 'index.json'), 'utf8'));
    return index && Array.isArray(index.files) ? index : null;
  } catch {
    return null;
  }
}

// Doc entries for the card: the file names are served under context/ by /api/doc.
function contextDocs(index) {
  return ((index && index.files) || []).map((f) => ({
    label: f.title,
    file: `context/${f.file}`,
    href: f.url || null,
    source: 'context',
    ...(f.error && { error: f.error }),
  }));
}

// Only a file listed in the task's own index.json is read, so a request cannot reach other files.
function readContextFile(root, key, file) {
  const index = readIndex(root, key);
  if (!index || file !== path.basename(file) || !index.files.some((f) => f.file === file)) return null;
  try {
    return fs.readFileSync(path.join(root, key, file));
  } catch {
    return null;
  }
}

// Everything the cache holds for a task: its own getContext, then each sub-task (serial, in the given order).
// The parent failing rejects the whole fetch; a sub-task failing is recorded on its entry and the rest is kept.
// Pages: parent first, then each sub-task, deduped by url (first wins); a page without url is always kept.
async function gatherContext(getContext, key, subtasks = []) {
  const parent = await getContext(key);
  const subs = [];
  for (const s of subtasks) {
    try {
      const r = await getContext(s.key);
      subs.push({ key: s.key, label: s.label, description: r.description || '', comments: r.comments || [], error: null, pages: r.pages || [] });
    } catch (e) {
      subs.push({ key: s.key, label: s.label, description: null, comments: [], error: e.message || String(e), pages: [] });
    }
  }
  const seen = new Set();
  const pages = [];
  for (const p of [...(parent.pages || []), ...subs.flatMap((s) => s.pages)]) {
    if (p.url) {
      if (seen.has(p.url)) continue;
      seen.add(p.url);
    }
    pages.push(p);
  }
  return {
    description: parent.description,
    comments: parent.comments || [],
    pages,
    subtasks: subs.map(({ key, label, description, comments, error }) => ({ key, label, description, comments, error })),
  };
}

// Serial background fetch: one key at a time, never two copies of one key, failed keys wait for force.
function createContextQueue({ getContext, root, onChange, log = console.error }) {
  const state = new Map(); // key -> { status, error? } after a run; 'fetching' while queued or running
  const waiting = new Set(); // keys queued or running
  const queue = [];
  let running = false;
  let idleWaiters = [];
  const changed = () => {
    try { onChange(); } catch (e) { log(`[task-context] onChange: ${e.message}`); }
  };
  async function runOne(key) {
    try {
      writeContext(root, key, await getContext(key));
      state.set(key, { status: 'ok' });
    } catch (e) {
      state.set(key, { status: 'error', error: e.message });
      log(`[task-context] ${key}: ${e.message}`);
    } finally {
      waiting.delete(key);
      changed();
    }
  }
  async function drain() {
    running = true;
    while (queue.length) await runOne(queue.shift());
    running = false;
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) resolve();
  }
  return {
    enqueue(key, { force = false } = {}) {
      if (!KEY_RE.test(key || '') || waiting.has(key)) return false;
      if (!force && state.get(key)?.status === 'error') return false;
      waiting.add(key);
      state.set(key, { status: 'fetching' });
      queue.push(key);
      changed();
      if (!running) drain();
      return true;
    },
    status(key) {
      return state.get(key) || { status: 'none' };
    },
    idle() {
      if (!running && queue.length === 0) return Promise.resolve();
      return new Promise((resolve) => idleWaiters.push(resolve));
    },
  };
}

module.exports = { contextRoot, slugify, renderContext, writeContext, readIndex, contextDocs, readContextFile, createContextQueue, gatherContext };
