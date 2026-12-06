// Script DocSource: the client writes one command that turns a URL into page markdown. Contract: docs/08 section 5.
// stdin { url }; stdout { title: string|null, markdown: string }; exit 0 = success.
import type { DocSource } from '../../ports/doc-source.ts';
import { ServiceError } from '../../ports/errors.ts';
import { runProcess } from '../process.ts';

const MAX_ERROR_CHARS = 300;

export interface DocScriptConfig {
  page?: string;
  timeoutMs: number;
}

export function scriptDocSource({ page, timeoutMs }: DocScriptConfig): DocSource {
  return {
    kind: 'script',
    // The script decides what it can read: every http(s) link in the issue text is offered to it.
    canRead(url: string): boolean {
      try {
        const u = new URL(url);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    },
    async getPage(url: string): Promise<{ title: string | null; markdown: string }> {
      if (!page) throw new ServiceError('docs', 'unsupported', 'Chưa cấu hình DOCS_SCRIPT_PAGE');
      let result;
      try {
        result = await runProcess({ cmd: page, args: [] }, { input: JSON.stringify({ url }), timeoutMs, shell: true });
      } catch (e) {
        throw new ServiceError('docs', 'failed', (e as Error).message);
      }
      if (result.timedOut) throw new ServiceError('docs', 'timeout', `Script quá ${timeoutMs / 1000} giây, đã dừng`);
      if (result.code !== 0) {
        const lines = result.stderr.split('\n').map((s) => s.trim()).filter(Boolean);
        const message = lines.length ? (lines[lines.length - 1] as string).slice(0, MAX_ERROR_CHARS) : `Script lỗi (exit ${result.code})`;
        throw new ServiceError('docs', 'failed', message);
      }
      let data: { title?: unknown; markdown?: unknown } | null;
      try {
        data = JSON.parse(result.stdout) as { title?: unknown; markdown?: unknown } | null;
      } catch {
        throw new ServiceError('docs', 'bad-output', 'Script trang trả về sai định dạng');
      }
      const titleOk = data?.title === null || typeof data?.title === 'string';
      if (!data || typeof data !== 'object' || !titleOk || typeof data.markdown !== 'string') {
        throw new ServiceError('docs', 'bad-output', 'Script trang trả về sai định dạng');
      }
      return { title: data.title as string | null, markdown: data.markdown };
    },
  };
}
