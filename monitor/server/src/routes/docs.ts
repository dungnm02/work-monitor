// A card's agent docs and their version history (docs/09 §3), the run log, and the run's diff.
import fs from 'node:fs';
import path from 'node:path';
import type { Card } from '../../../shared/src/state.ts';
import { docText, docsDir } from '../docs/agent-docs.ts';
import * as docHistory from '../docs/doc-history.ts';
import { readContextFile } from '../context/task-context.ts';
import { getRoute, send, type Ctx, type Route } from '../http/router.ts';

const DIFF_MAX = 1000000;
const DOC_SHA_RE = /^[0-9a-f]{7,40}$/;
const CONTEXT_NO_HISTORY = 'Tài liệu context không có lịch sử phiên bản';
const PLAIN = 'text/plain; charset=utf-8';

function param(ctx: Ctx, name: string): string {
  return ctx.url.searchParams.get(name) || '';
}

// The card when (key, file) is one of its listed docs: blocks ../, absolute paths and other keys.
function cardDoc(ctx: Ctx, key: string, file: string): Card | null {
  const card = ctx.monitor.cardFor(key);
  return card && card.docs.some((d) => d.file === file) ? card : null;
}

// The file text, or null when (key, file) is not one of the card's listed docs.
// With `rev`: the file at that commit in the task's doc-history repo (docs/09 §3); context/ has no history.
function readDoc(ctx: Ctx, key: string, file: string, rev: string | null): string | null {
  const card = cardDoc(ctx, key, file);
  if (!card) return null;
  if (rev != null) {
    if (!DOC_SHA_RE.test(rev)) throw new Error(`sha không hợp lệ: ${rev}`);
    if (file.startsWith('context/')) throw new Error(CONTEXT_NO_HISTORY);
    const dir = docsDir(card);
    const buf = dir ? docHistory.show(dir, rev, file) : null;
    return buf ? docText(Buffer.from(buf)) : null;
  }
  if (file.startsWith('context/')) {
    const buf = readContextFile(ctx.config.contextRoot, key, file.slice('context/'.length));
    return buf ? docText(buf) : null;
  }
  const dir = docsDir(card);
  if (!dir) return null;
  let buf: Buffer;
  try { buf = fs.readFileSync(path.join(dir, file)); } catch { return null; } // deleted or locked since listing
  return docText(buf);
}

export const docsRoutes: Route[] = [
  getRoute('/api/doc', (ctx) => {
    const text = readDoc(ctx, param(ctx, 'key'), param(ctx, 'file'), ctx.url.searchParams.get('rev'));
    return send(ctx.res, text == null ? 404 : 200, text == null ? 'Không có file này' : text, PLAIN);
  }),
  // Version list of one agent doc, newest first, 20 per page (docs/09 §3). Not for context/ (own cache).
  getRoute('/api/doc/versions', (ctx) => {
    const file = param(ctx, 'file');
    const card = cardDoc(ctx, param(ctx, 'key'), file);
    if (!card) return send(ctx.res, 404, { ok: false, reason: 'Không có file này' });
    if (file.startsWith('context/')) return send(ctx.res, 400, { ok: false, reason: CONTEXT_NO_HISTORY });
    const dir = docsDir(card);
    if (!dir) return send(ctx.res, 404, { ok: false, reason: 'Không có file này' }); // an agent doc always has its folder
    return send(ctx.res, 200, docHistory.versions(dir, file, { skip: Number(ctx.url.searchParams.get('skip') || 0) }));
  }),
  // Unified patch of one agent doc between two versions.
  getRoute('/api/doc/diff', (ctx) => {
    const file = param(ctx, 'file');
    const from = param(ctx, 'from');
    const to = param(ctx, 'to');
    if (!DOC_SHA_RE.test(from) || !DOC_SHA_RE.test(to)) return send(ctx.res, 400, { ok: false, reason: 'sha không hợp lệ' });
    const card = cardDoc(ctx, param(ctx, 'key'), file);
    if (!card) return send(ctx.res, 404, { ok: false, reason: 'Không có file này' });
    if (file.startsWith('context/')) return send(ctx.res, 400, { ok: false, reason: CONTEXT_NO_HISTORY });
    const dir = docsDir(card);
    if (!dir) return send(ctx.res, 404, { ok: false, reason: 'Không có file này' }); // an agent doc always has its folder
    const patch = docHistory.diff(dir, file, from, to);
    if (patch == null) return send(ctx.res, 404, { ok: false, reason: 'Không có phiên bản này' });
    return send(ctx.res, 200, patch, PLAIN);
  }),
  getRoute('/api/log', (ctx) => {
    const key = param(ctx, 'key');
    const agent = ctx.monitor.agentRunner();
    const card = agent ? ctx.monitor.cardFor(key) : undefined;
    const text = agent && card ? agent.runner.logTail(key, card.cwd) : null;
    return send(ctx.res, text == null ? 404 : 200, text == null ? 'Chưa có log' : text, PLAIN);
  }),
  getRoute('/api/diff', async (ctx) => {
    const { res, monitor } = ctx;
    const key = param(ctx, 'key');
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 404, 'Task chưa có worktree', PLAIN);
    const { runner } = agent;
    let text = await runner.diffAsync(key);
    // A peer review card has no worktree: the diff is the patch its run wrote into the repo.
    if (text == null) text = runner.patch(key);
    if (text == null) return send(res, 404, 'Task chưa có worktree', PLAIN);
    // Notes go first: the board hands everything from the first "diff --git" to diff2html, which drops stray lines.
    const head = (runner.isRunning(key) ? '(agent đang chạy — diff chưa xong)\n\n' : '')
      + (text.length > DIFF_MAX ? `… (cắt bớt, diff dài ${text.length} ký tự — mở editor để xem hết)\n\n` : '');
    return send(res, 200, head + (text.slice(0, DIFF_MAX) || '(không có thay đổi)'), PLAIN);
  }),
];
