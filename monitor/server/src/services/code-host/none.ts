// none CodeHost: no gh. It cannot list pull requests; the origin's branches stand in for them, so the
// peer-review branch suggestion still works. Passing the Vcs port into an adapter is allowed (it is a port).
import type { CodeHost, PullRequest } from '../../ports/code-host.ts';
import { ServiceError } from '../../ports/errors.ts';
import type { Vcs } from '../../ports/vcs.ts';

export function noneCodeHost(vcs: Vcs, repo: string | null, opts: { timeoutMs?: number } = {}): CodeHost {
  return {
    kind: 'none',
    capabilities: { pullRequests: false, review: false },
    async available() {
      return { ok: false, reason: 'Chưa cấu hình CODE_HOST=gh' };
    },
    async pullRequests({ head }): Promise<PullRequest[]> {
      if (!repo) return [];
      const branches = await vcs.remoteBranches(repo, opts);
      const needle = typeof head === 'string' && head !== '' ? head.toLowerCase() : null;
      return (needle ? branches.filter((b) => b.toLowerCase().includes(needle)) : branches).map((b) => ({
        number: 0,
        title: b,
        head: b,
        base: '',
        url: '',
        author: '',
        draft: false,
      }));
    },
    async pullRequestDiff(): Promise<never> {
      throw new ServiceError('github', 'unsupported', 'Chưa cấu hình CODE_HOST=gh');
    },
    async pullRequest(): Promise<never> {
      throw new ServiceError('github', 'unsupported', 'Chưa cấu hình CODE_HOST=gh');
    },
    async pullRequestComments(): Promise<never> {
      throw new ServiceError('github', 'unsupported', 'Chưa cấu hình CODE_HOST=gh');
    },
    async viewer(): Promise<never> {
      throw new ServiceError('github', 'unsupported', 'Chưa cấu hình CODE_HOST=gh');
    },
    async submitReview(): Promise<never> {
      throw new ServiceError('github', 'unsupported', 'Chưa cấu hình CODE_HOST=gh');
    },
  };
}
