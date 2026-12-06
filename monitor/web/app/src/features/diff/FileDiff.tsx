import { DiffModeEnum, DiffView } from '@git-diff-view/react';
import '@git-diff-view/react/styles/diff-view.css';
import { useMemo, useState } from 'react';
import { PILL } from '../../app/ui';
import { langOf } from './lang';
import { countChanges, type DiffChunk, hunksOf, isWholeFile, shouldCollapse } from './parse';

export type DiffLayout = 'side-by-side' | 'line-by-line';
const ERROR_TINT = 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]';

// One file of the diff: a header row (path, counts) and, when expanded, the diff itself.
// Collapsed files mount nothing, so a huge lockfile costs nothing until the user opens it.
export function FileDiff({ chunk, layout }: { chunk: DiffChunk; layout: DiffLayout }) {
  const [open, setOpen] = useState(() => !shouldCollapse(chunk.path, chunk.text));
  const counts = useMemo(() => countChanges(chunk.text), [chunk.text]);
  const hunks = useMemo(() => hunksOf(chunk.text, chunk.path), [chunk.text, chunk.path]);
  const lang = useMemo(() => langOf(chunk.path), [chunk.path]);
  const diffViewMode = layout === 'line-by-line' || isWholeFile(chunk) ? DiffModeEnum.Unified : DiffModeEnum.Split;

  return (
    <section className="overflow-hidden rounded-xl bg-bg pb-1 [&_.diff-line-content]:pr-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-xs hover:bg-chip"
      >
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="min-w-0 flex-1 truncate font-mono">{chunk.path}</span>
        {chunk.untracked && <span className={`${PILL} bg-ai text-ai-line`}>mới (chưa track)</span>}
        {/* A zero count stays neutral: only a real change gets the green or red tint. */}
        <span className={`${PILL} ${counts.added > 0 ? 'bg-done text-done-ink' : 'bg-chip text-muted'}`}>{`+${counts.added}`}</span>
        <span className={`${PILL} ${counts.deleted > 0 ? ERROR_TINT : 'bg-chip text-muted'}`}>{`−${counts.deleted}`}</span>
      </button>
      {open &&
        (hunks ? (
          <DiffView
            data={{
              oldFile: { fileName: chunk.path, fileLang: lang ?? null },
              newFile: { fileName: chunk.path, fileLang: lang ?? null },
              hunks: [hunks],
            }}
            diffViewMode={diffViewMode}
            // An unknown extension stays plain: the library would guess from the file name instead.
            diffViewHighlight={lang !== undefined}
          />
        ) : (
          <pre className="overflow-auto whitespace-pre px-3 pb-3 text-xs text-muted">{chunk.text}</pre>
        ))}
    </section>
  );
}
