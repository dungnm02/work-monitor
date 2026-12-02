import { useQuery } from '@tanstack/react-query';
import { ApiError, getText } from '../../api/client';
import { type DialogProps, useDrawerWide } from '../../app/dialog';
import { Doc } from '../../app/icons';
import { PILL } from '../../app/ui';
import { Markdown } from './Markdown';
import { headings } from './sections';

const ERROR_TINT = 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]';

// Read-only view of one agent doc. The query is owned by this dialog: closing it aborts the request.
export function DocDialog({ request }: DialogProps<'doc'>) {
  const { key, file } = request;
  const wide = useDrawerWide();
  const doc = useQuery({
    queryKey: ['doc', key, file],
    queryFn: ({ signal }) => getText(`/api/doc?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}`, signal),
  });
  const toc = wide && doc.isSuccess ? headings(doc.data) : [];
  const showToc = toc.length >= 2;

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
      {/* One <Markdown> in a conditional layout: toggling wide must not remount the diagrams. */}
      {doc.isSuccess && (
        <div className={showToc ? 'grid grid-cols-[240px_minmax(0,1fr)] gap-6' : undefined}>
          {showToc && (
            <nav aria-label="Mục lục" className="sticky top-0 max-h-[calc(100vh-10rem)] overflow-auto">
              <ul className="text-sm">
                {toc.map((heading) => (
                  <li key={heading.id} className={heading.level === 3 ? 'pl-3' : undefined}>
                    <button
                      type="button"
                      onClick={() => document.getElementById(heading.id)?.scrollIntoView({ block: 'start' })}
                      className="w-full py-0.5 text-left text-muted hover:text-text"
                    >
                      {heading.text}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <div className={showToc ? 'max-w-[960px]' : undefined}>
            <Markdown source={doc.data} />
          </div>
        </div>
      )}
    </article>
  );
}
