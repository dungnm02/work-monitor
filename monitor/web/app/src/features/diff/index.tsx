import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { getText } from '../../api/client';
import { type DialogOf, useDialog } from '../../app/dialog';
import { type DiffLayout, FileDiff } from './FileDiff';
import { splitDiff } from './parse';

const MODE_KEY = 'wm.diffMode';
const LAYOUTS: Array<{ value: DiffLayout; label: string }> = [
  { value: 'side-by-side', label: '2 cột' },
  { value: 'line-by-line', label: '1 cột' },
];

// The layout is remembered across dialogs, as the old board did (same stored values).
function readLayout(): DiffLayout {
  try {
    return localStorage.getItem(MODE_KEY) === 'line-by-line' ? 'line-by-line' : 'side-by-side';
  } catch {
    return 'side-by-side';
  }
}

function writeLayout(layout: DiffLayout): void {
  try {
    localStorage.setItem(MODE_KEY, layout);
  } catch {
    // Storage can be blocked: the choice then lasts for this dialog only.
  }
}

// Read-only diff of a task's worktree against its base branch.
// The request key comes from the dialog state, not from props: DialogHost spreads the request into the component
// and React strips a `key` prop, so props.key is undefined there.
export function DiffDialog(_props: DialogOf<'diff'>) {
  const { current } = useDialog();
  const key = current?.kind === 'diff' ? current.key : '';
  const [layout, setLayout] = useState<DiffLayout>(readLayout);
  const query = useQuery({
    queryKey: ['diff', key],
    queryFn: ({ signal }) => getText(`/api/diff?key=${encodeURIComponent(key)}`, signal),
  });
  const parsed = useMemo(() => splitDiff(query.data ?? ''), [query.data]);

  const choose = (next: DiffLayout) => {
    setLayout(next);
    writeLayout(next);
  };

  return (
    <div className="flex flex-col gap-3 p-4">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">{`🔀 Diff · ${key} (chỉ đọc)`}</h2>
        <span className="flex-1" />
        <fieldset className="flex gap-1">
          <legend className="sr-only">Kiểu hiển thị</legend>
          {LAYOUTS.map((l) => (
            <button
              key={l.value}
              type="button"
              aria-pressed={layout === l.value}
              onClick={() => choose(l.value)}
              className="rounded-md border border-line px-2 py-1 text-xs aria-pressed:bg-accent aria-pressed:text-white"
            >
              {l.label}
            </button>
          ))}
        </fieldset>
      </header>
      {query.isPending && <p className="text-muted">Đang tải…</p>}
      {query.isError && <p className="text-danger">{query.error.message}</p>}
      {query.isSuccess && (
        <>
          {parsed.head && <pre className="whitespace-pre-wrap text-xs text-muted">{parsed.head}</pre>}
          {parsed.files.length === 0 && !parsed.head && <p className="text-muted">Không có thay đổi</p>}
          {parsed.files.map((file) => (
            <FileDiff key={file.path} chunk={file} layout={layout} />
          ))}
        </>
      )}
    </div>
  );
}
