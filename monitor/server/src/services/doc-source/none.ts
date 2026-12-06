// No doc source: no link is readable, and a direct page request is a clear unsupported error.
import type { DocSource } from '../../ports/doc-source.ts';
import { ServiceError } from '../../ports/errors.ts';

export function noneDocSource(): DocSource {
  return {
    kind: 'none',
    canRead: () => false,
    async getPage(): Promise<never> {
      throw new ServiceError('docs', 'unsupported', 'Không có nguồn tài liệu');
    },
  };
}
