// gh CodeHost: open pull requests and their diffs through the gh CLI (docs/11-external-services.md 4.5).
// Read only. Flags, JSON field names and the auth stderr wording are UNVERIFIED on this machine.
import type { CodeHost, PullRequest } from '../../ports/code-host.ts';
import { ServiceError } from '../../ports/errors.ts';
import { runProcess } from '../process.ts';

const LIST_TIMEOUT_MS = 30000;
const DIFF_TIMEOUT_MS = 60000;
const MAX_ERROR_CHARS = 300;
// UNVERIFIED: the --json field names of `gh pr list`; author arrives as an object with a login.
const FIELDS = 'number,title,headRefName,baseRefName,url,author,isDraft';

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

export function ghCodeHost({ repo, timeoutMs = LIST_TIMEOUT_MS, fallback }: GhCodeHostConfig): CodeHost {
  async function run(args: string[], ms: number): Promise<string> {
    const s = spec(args);
    let result;
    try {
      result = await runProcess(s, { cwd: repo, timeoutMs: ms });
    } catch (e) {
      throw new ServiceError('github', 'failed', (e as Error).message);
    }
    if (result.timedOut) throw new ServiceError('github', 'timeout', `gh quá ${Math.round(ms / 1000)} giây, đã dừng`);
    if (result.code !== 0) throw failed(result.stderr, result.code);
    return result.stdout;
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
    capabilities: { pullRequests: true },
    available,
    async pullRequests(q): Promise<PullRequest[]> {
      if (fallback && !(await available()).ok) return fallback.pullRequests(q);
      const args = ['pr', 'list', '--state', 'open', '--json', FIELDS, '--limit', '100']; // UNVERIFIED flags
      if (q.reviewRequested) args.push('--search', 'review-requested:@me'); // UNVERIFIED
      else if (q.author) args.push('--author', q.author); // UNVERIFIED
      const stdout = await run(args, timeoutMs);
      let data: unknown;
      try {
        data = JSON.parse(stdout);
      } catch {
        throw badOutput();
      }
      if (!Array.isArray(data)) throw badOutput();
      const prs = data.map(toPullRequest);
      const needle = typeof q.head === 'string' && q.head !== '' ? q.head.toLowerCase() : null;
      return needle ? prs.filter((p) => p.head.toLowerCase().includes(needle)) : prs;
    },
    pullRequestDiff(number): Promise<string> {
      return run(['pr', 'diff', String(number)], DIFF_TIMEOUT_MS); // UNVERIFIED
    },
  };
}

function toPullRequest(value: unknown): PullRequest {
  const o = (value ?? {}) as Record<string, unknown>;
  const author = typeof o.author === 'object' && o.author !== null ? (o.author as Record<string, unknown>).login : o.author;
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
  return { number: o.number, title: o.title, head: o.headRefName, base: o.baseRefName, url: o.url, author, draft: o.isDraft };
}
