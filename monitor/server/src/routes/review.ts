// The comments of a PR review (docs/13 §5.1b): read the agent's suggestions, mark one wrong, and send the review on a click.
import fs from 'node:fs';
import path from 'node:path';
import { KEY_REASON, RevealBody, ReviewSubmitBody, ReviewWrongBody } from '../../../shared/src/api.ts';
import { appendEvent } from '../../../lib/events.js';
import {
  BLIND_REVIEW_EVENT,
  BLIND_REVIEW_FILE,
  buildReviewPayload,
  COMPARE_FILE,
  compareFindings,
  isReviewEvent,
  MAX_REVIEW_COMMENTS,
  parseSuggestedComments,
  SUBMITTED_REVIEW_FILE,
  SUGGESTED_COMMENTS_FILE,
  toInlineComment,
  WRONG_FINDINGS_FILE,
  type Comparison,
  type InlineComment,
  type SuggestedReview,
} from '../board/review-comments.ts';
import { getRoute, messageOf, postRoute, send, type Ctx, type Route } from '../http/router.ts';
import type { CodeHost } from '../ports/code-host.ts';
import { ServiceError } from '../ports/errors.ts';

const NO_RUNNER = 'Runner chưa bật';
const NO_SUGGESTIONS = 'Chưa có comment đề xuất';
const NO_REVIEW_YET = 'Chưa có lượt review nào hoàn tất';
const HEAD_MOVED = 'PR có commit mới sau lần review — chạy review lại trước khi gửi';
const NEED_GH = 'Cần CODE_HOST=gh để gửi review';
const EVENT_REASON = 'Chỉ gửi Comment hoặc Request changes';
const COMMENTS_REASON = 'Comment không hợp lệ';

// Written by the board (route below) only, so the shape is trusted once it is a list.
interface WrongFinding {
  id: string;
  path: string;
  line: number;
  body: string;
  reason: string;
  at: string;
}

// The review work dir of the key, or null when the runner is off or the key is not a task key.
function reviewDirOf(ctx: Ctx, key: string): string | null {
  return ctx.monitor.agentRunner()?.runner.reviewDir(key) ?? null;
}

// The suggestions file: null when missing; throws its reason when it does not parse.
function loadSuggestions(dir: string): SuggestedReview | null {
  const file = path.join(dir, SUGGESTED_COMMENTS_FILE);
  if (!fs.existsSync(file)) return null;
  const review = parseSuggestedComments(fs.readFileSync(file, 'utf8'));
  if (!review) throw new Error(`${SUGGESTED_COMMENTS_FILE} không đọc được`);
  return review;
}

// A JSON file of the review work dir; `missing` when there is none. Throws its reason when it does not parse.
function readJsonFile(dir: string, name: string, missing: unknown): unknown {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return missing;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`${name} không đọc được`);
  }
}

// An unreadable list is an error, not an empty one: a write after it would drop the entries it could not read.
function readWrongFindings(dir: string): WrongFinding[] {
  const wrong = readJsonFile(dir, WRONG_FINDINGS_FILE, []);
  if (!Array.isArray(wrong)) throw new Error(`${WRONG_FINDINGS_FILE} không đọc được`);
  return wrong as WrongFinding[];
}

// Every entry must be a valid comment (the parser's rules), and the list must fit one review.
function toInlineComments(list: unknown[]): InlineComment[] | null {
  if (list.length > MAX_REVIEW_COMMENTS) return null;
  const comments = list.map(toInlineComment);
  return comments.includes(null) ? null : (comments as InlineComment[]);
}

// Whether the user opened the findings: no blind.json yet means still blind (docs/13 §5.4 B).
function isRevealed(dir: string): boolean {
  return (readJsonFile(dir, BLIND_REVIEW_FILE, null) as { revealed?: unknown } | null)?.revealed === true;
}

// The comparison with the viewer's comments on the PR. A code-host failure gives no comparison, not an error (docs/13 §5.4 B).
async function compareOrReason(codeHost: CodeHost, head: { url: string; at: string } | null, suggested: SuggestedReview['comments']): Promise<{ compare: Comparison | null; compareError: string | null }> {
  if (!head) return { compare: null, compareError: NO_REVIEW_YET };
  try {
    const pr = await codeHost.pullRequest(head.url);
    const prComments = await codeHost.pullRequestComments(pr.number);
    const viewer = await codeHost.viewer();
    return { compare: compareFindings(suggested, prComments, viewer, head.at), compareError: null };
  } catch (e) {
    if (e instanceof ServiceError) return { compare: null, compareError: e.message };
    throw e;
  }
}

export const reviewRoutes: Route[] = [
  getRoute('/api/review/comments', (ctx) => {
    const dir = reviewDirOf(ctx, ctx.url.searchParams.get('key') || '');
    try {
      const review = dir ? loadSuggestions(dir) : null;
      if (!dir || !review) return send(ctx.res, 404, { ok: false, reason: NO_SUGGESTIONS });
      const submitted = readJsonFile(dir, SUBMITTED_REVIEW_FILE, null);
      if (!isRevealed(dir)) return send(ctx.res, 200, { ok: true, hidden: true, count: review.comments.length, submitted });
      return send(ctx.res, 200, {
        ok: true,
        hidden: false,
        event: review.event,
        summary: review.summary,
        comments: review.comments,
        wrong: readWrongFindings(dir),
        submitted,
        compare: readJsonFile(dir, COMPARE_FILE, null),
      });
    } catch (e) {
      return send(ctx.res, 422, { ok: false, reason: messageOf(e) });
    }
  }),

  // "Sai" on one suggestion: the comment is not sent, and the next run is told not to raise it again (docs/13 §9).
  postRoute('/api/review/wrong', ReviewWrongBody, ({ res, monitor }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: NO_RUNNER });
    const dir = agent.runner.reviewDir(body.key);
    if (!dir) return send(res, 400, { ok: false, reason: KEY_REASON });
    let review: SuggestedReview | null;
    let wrong: WrongFinding[];
    try {
      review = loadSuggestions(dir);
      wrong = readWrongFindings(dir);
    } catch (e) {
      return send(res, 422, { ok: false, reason: messageOf(e) });
    }
    if (!review) return send(res, 404, { ok: false, reason: NO_SUGGESTIONS });
    const comment = review.comments.find((c) => c.id === body.id);
    if (!comment) return send(res, 400, { ok: false, reason: `Không có comment ${body.id} trong lượt review` });
    const sameComment = (w: WrongFinding): boolean => w.id === comment.id && w.path === comment.path && w.line === comment.line;
    const next: WrongFinding[] = [
      ...wrong.filter((w) => !sameComment(w)),
      { id: comment.id, path: comment.path, line: comment.line, body: comment.body, reason: body.reason, at: new Date().toISOString() },
    ];
    fs.writeFileSync(path.join(dir, WRONG_FINDINGS_FILE), JSON.stringify(next, null, 2));
    return send(res, 200, { ok: true, wrong: next });
  }),

  // "Mở kết quả AI" or "Bỏ qua review mù": the findings open for good, and the skip is logged (docs/13 §5.4 B).
  postRoute('/api/review/reveal', RevealBody, async ({ res, monitor, config }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: NO_RUNNER });
    const dir = agent.runner.reviewDir(body.key);
    if (!dir) return send(res, 400, { ok: false, reason: KEY_REASON });
    let review: SuggestedReview | null;
    try {
      review = loadSuggestions(dir);
    } catch (e) {
      return send(res, 422, { ok: false, reason: messageOf(e) });
    }
    if (!review) return send(res, 404, { ok: false, reason: NO_SUGGESTIONS });
    const skipped = body.skip === true;
    fs.writeFileSync(path.join(dir, BLIND_REVIEW_FILE), JSON.stringify({ revealed: true, skipped, at: new Date().toISOString() }, null, 2));
    appendEvent({ source: 'board', event: BLIND_REVIEW_EVENT, task: body.key, skipped }, config.eventsPath);
    const { compare, compareError } = skipped
      ? { compare: null, compareError: null }
      : await compareOrReason(monitor.codeHost, agent.runner.reviewedHead(body.key), review.comments);
    // A comparison from an earlier reveal of this round must not outlive the new one.
    fs.rmSync(path.join(dir, COMPARE_FILE), { force: true });
    if (compare) fs.writeFileSync(path.join(dir, COMPARE_FILE), JSON.stringify(compare, null, 2));
    return send(res, 200, { ok: true, skipped, compare, compareError });
  }),

  // Posts one review (docs/13 §5.1b). Only this explicit POST sends anything; dryRun returns the exact payload instead.
  postRoute('/api/review/submit', ReviewSubmitBody, async ({ res, monitor }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: NO_RUNNER });
    const { codeHost } = monitor;
    if (!codeHost.capabilities.review) return send(res, 400, { ok: false, reason: NEED_GH });
    if (!isReviewEvent(body.event)) return send(res, 400, { ok: false, reason: EVENT_REASON });
    const comments = toInlineComments(body.comments);
    if (!comments) return send(res, 400, { ok: false, reason: COMMENTS_REASON });
    const dir = agent.runner.reviewDir(body.key);
    if (!dir) return send(res, 400, { ok: false, reason: KEY_REASON });
    const head = agent.runner.reviewedHead(body.key);
    if (!head) return send(res, 409, { ok: false, reason: NO_REVIEW_YET });
    // Blind review (docs/13 §5.4 B): nothing is sent before the user opens or skips the AI findings.
    let revealed: boolean;
    try { revealed = isRevealed(dir); } catch (e) { return send(res, 422, { ok: false, reason: messageOf(e) }); }
    if (!revealed) return send(res, 409, { ok: false, reason: 'Mở kết quả AI (hoặc bỏ qua review mù) trước khi gửi' });
    // One post per review round: the next run deletes this file.
    if (!body.dryRun && fs.existsSync(path.join(dir, SUBMITTED_REVIEW_FILE))) return send(res, 409, { ok: false, reason: 'Lượt review này đã được gửi lên PR' });
    try {
      const pr = await codeHost.pullRequest(head.url);
      if (pr.headSha !== head.sha) return send(res, 409, { ok: false, reason: HEAD_MOVED });
      const patch = await codeHost.pullRequestDiff(pr.number);
      const payload = buildReviewPayload({ event: body.event, summary: body.summary, comments, patch, harness: agent.config.reviewHarness });
      if (body.dryRun) return send(res, 200, { ok: true, preview: payload });
      const { url } = await codeHost.submitReview(pr.number, payload);
      const inline = payload.comments.length;
      fs.writeFileSync(path.join(dir, SUBMITTED_REVIEW_FILE), JSON.stringify({ at: new Date().toISOString(), url, event: payload.event, inline, moved: payload.moved }, null, 2));
      return send(res, 200, { ok: true, url, inline, moved: payload.moved });
    } catch (e) {
      if (e instanceof ServiceError) return send(res, 502, { ok: false, reason: e.message });
      throw e;
    }
  }),
];
