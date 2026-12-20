// Task context cache: the Jira description, comments and linked documentation pages of a task, stored as markdown.
// Storage: <root>/<KEY>/{jira.md, <slug>.md..., index.json}. Design: docs/superpowers/specs/2026-12-01-task-context-cache-design.md
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DocSource } from '../ports/doc-source.ts';
import type { IssueContext } from '../ports/issue-tracker.ts';
import { httpUrls } from './links.ts';

// Same shape as KEY_RE in runner/actions.ts; repeated here because the runner requires this module (a cycle would hide the export).
const KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;
const MAX_PAGE_CHARS = 500000;
const MAX_PAGES = 30;

export interface ContextComment {
  author?: string;
  created?: string;
  body?: string;
}

export interface ContextPage {
  title?: string | null;
  url?: string | null;
  content?: string | null;
  error?: string | null;
}

export interface ContextSubtask {
  key: string;
  label: string;
  kind?: 'related'; // a review card's linked implement task tree, not this task's own phase sub-tasks
  implement?: boolean; // the linked implement task itself, not one of its sub-tasks
  description?: string | null;
  comments?: ContextComment[];
  error?: string | null;
}

// What the board stores per task (gatherContext builds it from the tracker and the doc source).
export interface ContextData {
  description?: string | null;
  comments?: ContextComment[];
  pages?: ContextPage[];
  subtasks?: ContextSubtask[];
}

export interface GatheredContext {
  description?: string | null;
  comments: ContextComment[];
  pages: ContextPage[];
  subtasks: ContextSubtask[];
}

export interface ContextFile {
  file: string;
  title: string | null;
  url: string | null;
  error: string | null;
  text: string;
}

export interface ContextIndex {
  fetchedAt: string;
  files: { file: string; title: string | null; url: string | null; error: string | null }[];
  implementKey?: string;
}

export type ContextStatus = 'none' | 'fetching' | 'ok' | 'error';

export interface ContextQueue {
  enqueue(key: string, opts?: { force?: boolean }): boolean;
  status(key: string): { status: ContextStatus; error?: string };
  idle(): Promise<void>;
}

export function contextRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.WORK_MONITOR_CONTEXT_DIR || path.join(os.homedir(), '.work-monitor', 'context');
}

export function slugify(title: string | null | undefined): string {
  const s = String(title || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[Đđ]/g, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60).replace(/-+$/, '');
  return s || 'trang';
}

// A page's name: its title, else its url (a page with no string title must still have a label).
const pageLabel = (p: ContextPage): string => (typeof p.title === 'string' && p.title.trim() ? p.title : (p.url || 'Trang'));

// The page text for one page: heading, source line, then the content (cut at MAX_PAGE_CHARS) or the error.
function pageText(page: ContextPage): string {
  const body = page.content == null
    ? `Không đọc được: ${page.error || '(không rõ lý do)'}`
    : page.content.length > MAX_PAGE_CHARS
      ? `${page.content.slice(0, MAX_PAGE_CHARS)}\n\n… (cắt bớt, trang dài ${page.content.length} ký tự)`
      : page.content;
  return [`# ${pageLabel(page)}`, page.url ? `Nguồn: ${page.url}` : '', body].filter(Boolean).join('\n\n');
}

// Comments oldest first, each under a heading of the given level ('###' for the task, '####' inside a sub-task).
function commentList(comments: ContextComment[], level: string): string {
  if (!comments.length) return '(không có comment)';
  const sorted = [...comments].sort((a, b) => (Date.parse(a.created ?? '') || 0) - (Date.parse(b.created ?? '') || 0));
  return sorted.map((c) => `${level} ${c.author || '(ẩn danh)'} · ${c.created || ''}\n\n${c.body || ''}`).join('\n\n');
}

// One phase sub-task: its description and comments, or the error that stopped its fetch.
function subtaskSection(s: ContextSubtask): string {
  const head = s.kind === 'related' ? `## Related ${s.label} · ${s.key}` : `## Sub-task ${s.label} · ${s.key}`;
  if (s.error) return `${head}\n\nKhông lấy được: ${s.error}`;
  return `${head}\n\n### Description\n\n${s.description || '(không có mô tả)'}\n\n### Comments\n\n${commentList(s.comments || [], '####')}`;
}

export const IMPLEMENT_TASK_LABEL = 'Implement task';

// True when the cached task's index records the linked implement task as its Related implement key.
export function hasImplementContext(index: Pick<ContextIndex, 'implementKey'> | null | undefined, implementKey: string): boolean {
  return !!index && index.implementKey === implementKey;
}

// Context data -> [{ file, title, url, error, text }]: jira.md first, then one file per page.
export function renderContext({ key, description, comments = [], pages = [], subtasks = [] }: ContextData & { key: string }): ContextFile[] {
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
  const files: ContextFile[] = [{ file: 'jira.md', title: 'Jira', url: null, error: null, text: `${jiraSections.join('\n\n')}\n` }];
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
export function writeContext(root: string, key: string, data: ContextData, now: Date = new Date()): ContextIndex {
  if (!KEY_RE.test(key || '')) throw new Error(`Mã task không hợp lệ: ${key}`);
  const files = renderContext({ ...data, key });
  const implementKey = data.subtasks?.find((s) => s.implement)?.key;
  const index: ContextIndex = {
    fetchedAt: now.toISOString(),
    files: files.map(({ file, title, url, error }) => ({ file, title, url, error })),
    ...(implementKey ? { implementKey } : {}),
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
export function readIndex(root: string, key: string): ContextIndex | null {
  if (!KEY_RE.test(key || '')) return null;
  try {
    const index = JSON.parse(fs.readFileSync(path.join(root, key, 'index.json'), 'utf8')) as ContextIndex | null;
    return index && Array.isArray(index.files) ? index : null;
  } catch {
    return null;
  }
}

// Doc entries for the card: the file names are served under context/ by /api/doc.
export function contextDocs(index: ContextIndex | null): { label: string | null; file: string; href: string | null; source: 'context'; error?: string }[] {
  return ((index && index.files) || []).map((f) => ({
    label: f.title,
    file: `context/${f.file}`,
    href: f.url || null,
    source: 'context',
    ...(f.error ? { error: f.error } : {}),
  }));
}

// Only a file listed in the task's own index.json is read, so a request cannot reach other files.
export function readContextFile(root: string, key: string, file: string): Buffer | null {
  const index = readIndex(root, key);
  if (!index || file !== path.basename(file) || !index.files.some((f) => f.file === file)) return null;
  try {
    return fs.readFileSync(path.join(root, key, file));
  } catch {
    return null;
  }
}

export interface ContextSources {
  tracker: { getIssueContext(key: string): Promise<IssueContext> };
  docs: DocSource;
}

// Every distinct http(s) link in the issue part (description then comments), in order of appearance.
function linksOf(ctx: IssueContext): string[] {
  return [...new Set([...httpUrls(ctx.description), ...(ctx.comments || []).flatMap((c) => httpUrls(c.body))])];
}

// Everything the cache holds for a task: its own Jira part, then each sub-task (serial, in the given order).
// The parent failing rejects the whole fetch; a sub-task failing is recorded on its entry and the rest is kept.
// Pages: every link the DocSource can read, parent first then sub-tasks, fetched once, deduped by url.
export async function gatherContext(
  { tracker, docs }: ContextSources,
  key: string,
  subtasks: { key: string; label: string; kind?: 'related'; implement?: boolean }[] = [],
): Promise<GatheredContext> {
  const parent = await tracker.getIssueContext(key);
  const subs: (ContextSubtask & { links: string[] })[] = [];
  for (const s of subtasks) {
    const kind = s.kind ? { kind: s.kind } : {};
    const implement = s.implement ? { implement: true } : {};
    try {
      const r = await tracker.getIssueContext(s.key);
      subs.push({ key: s.key, label: s.label, ...kind, ...implement, description: r.description || '', comments: r.comments || [], error: null, links: linksOf(r) });
    } catch (e) {
      subs.push({ key: s.key, label: s.label, ...kind, ...implement, description: null, comments: [], error: (e as Error).message || String(e), links: [] });
    }
  }
  const pages: ContextPage[] = [];
  for (const url of [...new Set([...linksOf(parent), ...subs.flatMap((s) => s.links)])]) {
    if (!docs.canRead(url)) continue;
    try {
      const page = await docs.getPage(url);
      pages.push({ title: page.title, url, content: page.markdown });
    } catch (e) {
      pages.push({ title: url, url, content: null, error: (e as Error).message || String(e) });
    }
  }
  return {
    description: parent.description,
    comments: parent.comments || [],
    pages,
    subtasks: subs.map(({ key, label, kind, implement, description, comments, error }) => ({
      key,
      label,
      ...(kind ? { kind } : {}),
      ...(implement ? { implement } : {}),
      description,
      comments,
      error,
    })),
  };
}

// Serial background fetch: one key at a time, never two copies of one key, failed keys wait for force.
export function createContextQueue({ getContext, root, onChange, log = console.error }: {
  getContext: (key: string) => Promise<ContextData>;
  root: string;
  onChange: () => void;
  log?: (line: string) => void;
}): ContextQueue {
  const state = new Map<string, { status: ContextStatus; error?: string }>(); // key -> status after a run; 'fetching' while queued or running
  const waiting = new Set<string>(); // keys queued or running
  const queue: string[] = [];
  let running = false;
  let idleWaiters: (() => void)[] = [];
  const changed = () => {
    try { onChange(); } catch (e) { log(`[task-context] onChange: ${(e as Error).message}`); }
  };
  async function runOne(key: string): Promise<void> {
    try {
      writeContext(root, key, await getContext(key));
      state.set(key, { status: 'ok' });
    } catch (e) {
      const message = (e as Error).message;
      state.set(key, { status: 'error', error: message });
      log(`[task-context] ${key}: ${message}`);
    } finally {
      waiting.delete(key);
      changed();
    }
  }
  async function drain(): Promise<void> {
    running = true;
    while (queue.length) await runOne(queue.shift() as string);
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
      if (!running) void drain();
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
