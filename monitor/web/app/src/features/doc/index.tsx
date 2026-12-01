import { useQuery } from '@tanstack/react-query';
import { ApiError, getText } from '../../api/client';
import type { DialogProps } from '../../app/dialog';
import { Doc } from '../../app/icons';
import { PILL } from '../../app/ui';
import { Markdown } from './Markdown';

const ERROR_TINT = 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]';

// Read-only view of one agent doc. The query is owned by this dialog: closing it aborts the request.
export function DocDialog({ request }: DialogProps<'doc'>) {
  const { key, file } = request;
  const doc = useQuery({
    queryKey: ['doc', key, file],
    queryFn: ({ signal }) => getText(`/api/doc?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}`, signal),
  });

  return (
    <article className="p-5">
      <h2 className="mb-4 flex items-center gap-2 break-all text-[17px] font-bold">
        <Doc className="h-5 w-5" />
        {`${file} · ${key} (chỉ đọc)`}
      </h2>
      {doc.isPending && <p className="text-sm text-muted">Đang tải…</p>}
      {doc.isError && (
        <p className={`${PILL} ${ERROR_TINT}`}>{doc.error instanceof ApiError ? doc.error.reason : String(doc.error)}</p>
      )}
      {doc.isSuccess && <Markdown source={doc.data} />}
    </article>
  );
}
