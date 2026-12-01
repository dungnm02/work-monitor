import { useQuery } from '@tanstack/react-query';
import { ApiError, getText } from '../../api/client';
import type { DialogProps } from '../../app/dialog';
import { Markdown } from './Markdown';

// Read-only view of one agent doc (📄). The query is owned by this dialog: closing it aborts the request.
export function DocDialog({ request }: DialogProps<'doc'>) {
  const { key, file } = request;
  const doc = useQuery({
    queryKey: ['doc', key, file],
    queryFn: ({ signal }) => getText(`/api/doc?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}`, signal),
  });

  return (
    <article className="p-5">
      <h2 className="mb-3 break-all text-base font-semibold">{`📄 ${file} · ${key} (chỉ đọc)`}</h2>
      {doc.isPending && <p className="text-sm text-muted">Đang tải…</p>}
      {doc.isError && <p className="text-sm text-danger">{doc.error instanceof ApiError ? doc.error.reason : String(doc.error)}</p>}
      {doc.isSuccess && <Markdown source={doc.data} />}
    </article>
  );
}
