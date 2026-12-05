import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { getText } from '../../api/client';
import type { DialogProps } from '../../app/dialog';
import { Diff } from '../../app/icons';
import { type DiffLayout, FileDiff } from './FileDiff';
import { splitDiff } from './parse';

const MODE_KEY = 'wm.diffMode';
const LAYOUTS: Array<{ value: DiffLayout; label: string }> = [
  { value: 'side-by-side', label: '2 cột' },
  { value: 'line-by-line', label: '1 cột' },
];
const ERROR_TINT = 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]';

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
export function DiffDialog({ request }: DialogProps<'diff'>) {
  const { key } = request;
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
    <div className="flex flex-col gap-3 p-5">
      <header className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-[17px] font-bold">
          <Diff className="h-5 w-5" />
          {`Diff · ${key} (chỉ đọc)`}
        </h2>
        <span className="flex-1" />
        <fieldset className="flex gap-1 rounded-xl bg-chip p-1">
          <legend className="sr-only">Kiểu hiển thị</legend>
          {LAYOUTS.map((l) => (
            <button
              key={l.value}
              type="button"
              aria-pressed={layout === l.value}
              onClick={() => choose(l.value)}
              className="rounded-lg px-2.5 py-1 text-xs font-semibold text-muted hover:text-text aria-pressed:bg-accent aria-pressed:text-on-accent"
            >
              {l.label}
            </button>
          ))}
        </fieldset>
      </header>
      {query.isPending && <p className="text-muted">Đang tải…</p>}
      {query.isError && <p className={`rounded-xl px-3 py-2 text-sm ${ERROR_TINT}`}>{query.error.message}</p>}
      {query.isSuccess && (
        <>
          {/* The git stat counts tracked files only: with untracked ones in the list it would contradict the list. */}
          {parsed.head && !parsed.files.some((file) => file.untracked) && (
            <pre className="whitespace-pre-wrap rounded-xl bg-bg p-3 text-xs text-muted">{parsed.head}</pre>
          )}
          {parsed.files.length === 0 && !parsed.head && <p className="text-muted">Không có thay đổi</p>}
          {parsed.files.map((file) => (
            <FileDiff key={file.path} chunk={file} layout={layout} />
          ))}
        </>
      )}
    </div>
  );
}
