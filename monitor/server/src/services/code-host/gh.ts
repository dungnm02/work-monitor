// gh CodeHost: pull requests, their diffs and their comments through the gh CLI (docs/11-external-services.md 4.5).
// Reads, plus one review POST per user click (submitReview). Flags and JSON field names verified 2026-12-07 with gh 2.96.0; the auth stderr wording is still UNVERIFIED (logged-out gh not tested).
import type { CodeHost, PullRequest, PullRequestComment } from '../../ports/code-host.ts';
import { ServiceError } from '../../ports/errors.ts';
import { runProcess } from '../process.ts';

const LIST_TIMEOUT_MS = 30000;
const DIFF_TIMEOUT_MS = 60000;
const COMMENTS_TIMEOUT_MS = 60000;
const SUBMIT_TIMEOUT_MS = 60000;
const MAX_ERROR_CHARS = 300;
// verified 2026-12-07 with gh 2.96.0: the --json field names of `gh pr list`; author arrives as an object with a login.
const FIELDS = 'number,title,headRefName,baseRefName,url,author,isDraft';
// verified 2026-12-07 with gh 2.96.0: headRefOid is the head commit; `gh pr view <url> --json …` accepts a full URL too.
const VIEW_FIELDS = `${FIELDS},headRefOid`;
// verified 2026-12-07 with gh 2.96.0: `gh repo view --json nameWithOwner` prints { "nameWithOwner": "owner/repo" }.
const REPO_FIELDS = 'nameWithOwner';

export interface GhCodeHostConfig {
  repo: string; // every gh command runs here
  timeoutMs?: number;
  fallback?: CodeHost; // the none behaviour while gh is missing or logged out
}

// gh is a .cmd shim on Windows, so a direct spawn misses it: cmd.exe resolves PATH + PATHEXT in order.
// All arguments are constants or a PR number, none of them come from a user.
function spec(args: string[]): { cmd: string; args: string[]; verbatim?: boolean } {
  if (process.platform !== 'win32') return { cmd: 'gh', args };
  const line = ['gh', ...args].map((a) => (/[\s()]/.test(a) ? `"${a}"` : a)).join(' ');
  return { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
}

// UNVERIFIED: gh words a missing login with "auth" / "login" on stderr.
function failed(stderr: string, code: number | null): ServiceError {
  const text = stderr.split('\n').map((s) => s.trim()).filter(Boolean).pop() || `gh lỗi (exit ${code})`;
  return new ServiceError('github', /auth|login/i.test(stderr) ? 'auth' : 'failed', text.slice(0, MAX_ERROR_CHARS));
}

function badOutput(): ServiceError {
  return new ServiceError('github', 'bad-output', 'gh trả về sai định dạng JSON');
}

function badInput(what: string): ServiceError {
  return new ServiceError('github', 'failed', `${what} không hợp lệ`);
}

// A PR is named by a full URL or a positive number; a leading "-" would read as a gh flag.
function prTarget(urlOrNumber: string | number): string {
  const text = String(urlOrNumber ?? '').trim();
  if (!text || text.startsWith('-') || /\s/.test(text)) throw badInput('PR');
  return text;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

// One entry of the three comment endpoints -> PullRequestComment; null for an entry the port cannot use.
function toComment(value: unknown, kind: PullRequestComment['kind']): PullRequestComment | null {
  const o = asRecord(value);
  if (!o) return null;
  const user = asRecord(o.user);
  const author = typeof user?.login === 'string' ? user.login : '';
  const body = typeof o.body === 'string' ? o.body : '';
  if (!author || !body.trim()) return null; // a review with only inline comments has an empty body
  const path = typeof o.path === 'string' ? o.path : null;
  const line = typeof o.line === 'number' ? o.line : typeof o.original_line === 'number' ? o.original_line : null;
  const createdAt = typeof o.created_at === 'string' ? o.created_at : typeof o.submitted_at === 'string' ? o.submitted_at : '';
  return { author, path: kind === 'inline' ? path : null, line: kind === 'inline' ? line : null, body, createdAt, kind };
}

export function ghCodeHost({ repo, timeoutMs = LIST_TIMEOUT_MS, fallback }: GhCodeHostConfig): CodeHost {
  let repoName: Promise<string> | null = null;
  let login: Promise<string> | null = null;

  async function run(args: string[], ms: number, input?: string): Promise<string> {
    const s = spec(args);
    let result;
    try {
      result = await runProcess(s, { cwd: repo, input, timeoutMs: ms });
    } catch (e) {
      throw new ServiceError('github', 'failed', (e as Error).message);
    }
    if (result.timedOut) throw new ServiceError('github', 'timeout', `gh quá ${Math.round(ms / 1000)} giây, đã dừng`);
    if (result.code !== 0) throw failed(result.stderr, result.code);
    return result.stdout;
  }

  // owner/repo of the configured repo, read once and kept for later comment calls.
  function ownerRepo(): Promise<string> {
    if (repoName) return repoName;
    const job = run(['repo', 'view', '--json', REPO_FIELDS], timeoutMs).then((stdout) => {
      let data: unknown;
      try {
        data = JSON.parse(stdout);
      } catch {
        throw badOutput();
      }
      const slug = asRecord(data)?.nameWithOwner;
      if (typeof slug !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug)) throw badOutput();
      return slug;
    });
    repoName = job;
    job.catch(() => { if (repoName === job) repoName = null; }); // a failed lookup is retried on the next call
    return job;
  }

  // One comment endpoint -> entries; an unreadable answer is bad-output, a single odd entry is skipped.
  async function comments(path: string, kind: PullRequestComment['kind']): Promise<PullRequestComment[]> {
    const stdout = await run(['api', path], COMMENTS_TIMEOUT_MS); // shortcut: first page only (30 per endpoint), enough for a normal PR
    let data: unknown;
    try {
      data = JSON.parse(stdout);
    } catch {
      throw badOutput();
    }
    if (!Array.isArray(data)) throw badOutput();
    return data.map((entry) => toComment(entry, kind)).filter((c): c is PullRequestComment => c !== null);
  }

  async function available(): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      await run(['auth', 'status'], timeoutMs);
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e instanceof ServiceError ? e.message : String(e) };
    }
  }

  return {
    kind: 'gh',
    capabilities: { pullRequests: true, review: true },
    available,
    async pullRequests(q): Promise<PullRequest[]> {
      if (fallback && !(await available()).ok) return fallback.pullRequests(q);
      const args = ['pr', 'list', '--state', 'open', '--json', FIELDS, '--limit', '100']; // verified 2026-12-07 with gh 2.96.0
      if (q.reviewRequested) args.push('--search', 'review-requested:@me'); // verified: accepted, empty list on the probe account
      else if (q.author) args.push('--author', q.author); // verified with @me
      const stdout = await run(args, timeoutMs);
      let data: unknown;
      try {
        data = JSON.parse(stdout);
      } catch {
        throw badOutput();
      }
      if (!Array.isArray(data)) throw badOutput();
      const prs = data.map((entry) => toPullRequest(entry, false));
      const needle = typeof q.head === 'string' && q.head !== '' ? q.head.toLowerCase() : null;
      return needle ? prs.filter((p) => p.head.toLowerCase().includes(needle)) : prs;
    },
    async pullRequest(urlOrNumber): Promise<PullRequest> {
      const target = prTarget(urlOrNumber);
      const stdout = await run(['pr', 'view', target, '--json', VIEW_FIELDS], timeoutMs); // verified with a full URL; a PR number is still UNVERIFIED
      let data: unknown;
      try {
        data = JSON.parse(stdout);
      } catch {
        throw badOutput();
      }
      return toPullRequest(data, true);
    },
    pullRequestDiff(number): Promise<string> {
      return run(['pr', 'diff', String(number)], DIFF_TIMEOUT_MS); // verified 2026-12-07 with gh 2.96.0
    },
    async pullRequestComments(number): Promise<PullRequestComment[]> {
      if (!Number.isInteger(number) || number <= 0) throw badInput('Số PR');
      const slug = await ownerRepo();
      const n = String(number);
      const [inline, reviews, issue] = await Promise.all([
        comments(`repos/${slug}/pulls/${n}/comments`, 'inline'), // verified 2026-12-07 with gh 2.96.0 (inline + review entries seen; issue entries not sampled)
        comments(`repos/${slug}/pulls/${n}/reviews`, 'review'),
        comments(`repos/${slug}/issues/${n}/comments`, 'issue'),
      ]);
      return [...inline, ...reviews, ...issue].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    // Cached once a lookup succeeds; a failed one is retried on the next call (as ownerRepo does).
    viewer(): Promise<string> {
      if (login) return login;
      // verified 2026-12-07 with gh 2.96.0: `gh api user --jq .login` prints the login of the signed-in user.
      const job = run(['api', 'user', '--jq', '.login'], timeoutMs).then((stdout) => {
        const name = stdout.trim();
        if (!name) throw badOutput();
        return name;
      });
      login = job;
      job.catch(() => { if (login === job) login = null; });
      return job;
    },
    // verified 2026-12-07 with gh 2.96.0: POST to pulls/{n}/reviews with the JSON body on stdin (`--input -`); html_url is the review's page.
    async submitReview(number, review): Promise<{ url: string | null }> {
      if (!Number.isInteger(number) || number <= 0) throw badInput('Số PR');
      if (review.event !== 'COMMENT' && review.event !== 'REQUEST_CHANGES') throw badInput('Sự kiện review');
      const slug = await ownerRepo();
      const payload = {
        event: review.event,
        body: review.body,
        comments: review.comments.map((c) => ({ path: c.path, line: c.line, side: 'RIGHT', body: c.body })),
      };
      const stdout = await run(['api', `repos/${slug}/pulls/${number}/reviews`, '--method', 'POST', '--input', '-'], SUBMIT_TIMEOUT_MS, JSON.stringify(payload));
      // The POST already succeeded here: an unreadable reply must not look like a failure, or a retry posts twice.
      let data: unknown = null;
      try { data = JSON.parse(stdout); } catch { /* keep url null */ }
      const url = asRecord(data)?.html_url;
      return { url: typeof url === 'string' ? url : null };
    },
  };
}

function toPullRequest(value: unknown, wantHeadSha: boolean): PullRequest {
  const o = asRecord(value) ?? {};
  const author = asRecord(o.author)?.login ?? o.author;
  if (
    typeof o.number !== 'number'
    || typeof o.title !== 'string'
    || typeof o.headRefName !== 'string'
    || typeof o.baseRefName !== 'string'
    || typeof o.url !== 'string'
    || typeof author !== 'string'
    || typeof o.isDraft !== 'boolean'
  ) {
    throw badOutput();
  }
  const headSha = typeof o.headRefOid === 'string' && /^[0-9a-f]{7,40}$/i.test(o.headRefOid) ? o.headRefOid : undefined;
  if (wantHeadSha && !headSha) throw badOutput();
  return { number: o.number, title: o.title, head: o.headRefName, base: o.baseRefName, url: o.url, author, draft: o.isDraft, ...(headSha ? { headSha } : {}) };
}
