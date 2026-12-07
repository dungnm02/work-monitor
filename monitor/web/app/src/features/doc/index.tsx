import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, getJson, getText } from '../../api/client';
import { type DialogProps, useDrawerWide } from '../../app/dialog';
import { Doc } from '../../app/icons';
import { BTN_SECONDARY, CARD_BTN, PILL } from '../../app/ui';
import { useBoardCard } from '../card/useBoardCard';
import { splitDiff } from '../diff/parse';
import { DecisionPanel } from './DecisionPanel';
import { Markdown, type MarkdownHandle } from './Markdown';
import { headings, outline } from './sections';

// The diff library is heavy: it loads only after "So với bản trước" is pressed.
const FileDiff = lazy(() => import('../diff/FileDiff').then((m) => ({ default: m.FileDiff })));

const ERROR_TINT = 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]';
const OLD_TINT = 'bg-[#fef3c7] text-[#92400e] dark:bg-[#451a03] dark:text-[#fcd34d]';
const TOOL = 'min-h-8 rounded-lg px-2.5 text-xs font-semibold text-muted hover:bg-chip aria-pressed:bg-accent aria-pressed:text-on-accent';
const PAGE = 20;

interface DocVersion {
  sha: string;
  n: number;
  at: string;
  message: string;
}

// Runner statuses are written in English in the version message; the picker shows them in Vietnamese.
const STATUS_VI: Record<string, string> = { done: 'xong', 'needs-fix': 'cần sửa' };

const two = (n: number) => String(n).padStart(2, '0');

// One row of the picker: the runner's "run 3 · " prefix is the v, so it is dropped. Day and time (dd/MM HH:mm) tell versions apart;
// they are written out by hand because the locale formats differ between browsers.
function versionLabel(v: DocVersion): string {
  const date = new Date(v.at);
  const when = Number.isNaN(date.getTime())
    ? ''
    : `${two(date.getDate())}/${two(date.getMonth() + 1)} ${two(date.getHours())}:${two(date.getMinutes())}`;
  const message = v.message.replace(/^run \d+ · /, '').replace(/\b(done|needs-fix)\b/g, (status) => STATUS_VI[status] ?? status);
  return [`v${v.n}`, message, when].filter(Boolean).join(' · ');
}

// Read-only view of one agent doc. The query is owned by this dialog: closing it aborts the request.
// A file with history gets a version picker; older versions are fetched with ?rev (docs/09 §3).
export function DocDialog({ request }: DialogProps<'doc'>) {
  const { key, file } = request;
  const wide = useDrawerWide();
  // Why the doc is stale: the doc chip shows only ⚠ and a tooltip, which the keyboard cannot reach.
  const staleReason = useBoardCard(key)?.docs.find((d) => d.file === file)?.stale;
  const [rev, setRev] = useState<string | null>(null);
  const [diff, setDiff] = useState(false);
  // context/ files keep their own cache and have no history (the server answers 400).
  const history = !file.startsWith('context/');
  const versionsQuery = useInfiniteQuery({
    queryKey: ['doc-versions', key, file],
    enabled: history,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      getJson<DocVersion[]>(
        `/api/doc/versions?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}&skip=${pageParam}`,
        undefined,
        signal,
      ),
    getNextPageParam: (last, _pages, lastParam) => (last.length === PAGE ? lastParam + PAGE : undefined),
  });
  const versions = useMemo(() => versionsQuery.data?.pages.flat() ?? [], [versionsQuery.data]);
  const selectedAt = rev === null ? 0 : versions.findIndex((v) => v.sha === rev);
  const selected = selectedAt >= 0 ? versions[selectedAt] : undefined;
  const previous = selectedAt >= 0 ? versions[selectedAt + 1] : undefined;
  const doc = useQuery({
    queryKey: ['doc', key, file, rev],
    queryFn: ({ signal }) =>
      getText(
        `/api/doc?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}${rev ? `&rev=${encodeURIComponent(rev)}` : ''}`,
        signal,
      ),
    // The based-on line (docs/09) is for the runner; raw HTML would show it as text.
    select: (text) => text.replace(/^<!--\s*based-on:[^\n]*-->\r?\n/, ''),
  });
  const patch = useQuery({
    queryKey: ['doc-diff', key, file, previous?.sha, selected?.sha],
    enabled: diff && previous !== undefined && selected !== undefined,
    queryFn: ({ signal }) =>
      getText(
        `/api/doc/diff?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}&from=${previous?.sha}&to=${selected?.sha}`,
        signal,
      ),
  });
  const parsed = useMemo(() => splitDiff(patch.data ?? ''), [patch.data]);
  const toc = useMemo(() => (wide && doc.isSuccess && !diff ? headings(doc.data) : []), [wide, doc.isSuccess, doc.data, diff]);
  const minutes = useMemo(() => (doc.isSuccess ? outline(doc.data).minutes : 0), [doc.isSuccess, doc.data]);
  const showToc = toc.length >= 2;
  const docRef = useRef<HTMLDivElement>(null);
  const markdownRef = useRef<MarkdownHandle>(null);
  const [activeHeadingId, setActiveHeadingId] = useState<string>();

  // The TOC marks the section whose heading is in the top 30% of the view. Markdown draws long docs in idle batches,
  // so a MutationObserver watches for headings that mount later.
  useEffect(() => {
    const root = docRef.current;
    if (!root || toc.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) setActiveHeadingId(entry.target.id);
      },
      { rootMargin: '0px 0px -70% 0px' },
    );
    const observeHeadings = () => {
      for (const heading of toc) {
        const element = document.getElementById(heading.id);
        if (element) observer.observe(element);
      }
    };
    observeHeadings();
    const mutations = new MutationObserver(observeHeadings);
    mutations.observe(root, { childList: true, subtree: true });
    return () => {
      mutations.disconnect();
      observer.disconnect();
    };
  }, [toc]);

  const choose = (sha: string) => {
    setRev(sha === versions[0]?.sha ? null : sha);
    setDiff(false);
  };

  return (
    <article className="p-5">
      <header className="mb-4 flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 break-all text-[17px] font-bold">
          <Doc className="h-5 w-5" />
          {`${file} · ${key} (chỉ đọc)`}
        </h2>
        {doc.isSuccess && !diff && (
          <span className={`${PILL} bg-chip text-muted`}>{`đọc ~${minutes} phút`}</span>
        )}
        {versions.length >= 2 && (
          <select
            aria-label="Phiên bản"
            value={rev ?? versions[0]?.sha}
            onChange={(e) => choose(e.target.value)}
            className={`${TOOL} py-0`}
          >
            {versions.map((v) => (
              <option key={v.sha} value={v.sha}>
                {versionLabel(v)}
              </option>
            ))}
          </select>
        )}
        {versionsQuery.hasNextPage && (
          <button
            type="button"
            disabled={versionsQuery.isFetchingNextPage}
            onClick={() => void versionsQuery.fetchNextPage()}
            className={TOOL}
          >
            Xem thêm
          </button>
        )}
        {previous !== undefined && (
          <button
            type="button"
            aria-pressed={diff}
            onClick={() => setDiff((v) => !v)}
            className={`${BTN_SECONDARY} ${CARD_BTN} aria-pressed:bg-accent aria-pressed:text-on-accent`}
          >
            So với bản trước
          </button>
        )}
      </header>
      {staleReason && <p className="mb-4 text-sm font-semibold text-warn">{`⚠ ${staleReason}`}</p>}
      {rev && selected && (
        <div role="status" className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm ${OLD_TINT} mb-4`}>
          {`Đang xem bản cũ v${selected.n} — `}
          <button
            type="button"
            onClick={() => {
              setRev(null);
              setDiff(false);
            }}
            className="underline"
          >
            Về bản mới nhất
          </button>
        </div>
      )}
      {doc.isPending && <p className="text-sm text-muted">Đang tải…</p>}
      {doc.isError && <p className={`${PILL} ${ERROR_TINT}`}>{doc.error instanceof ApiError ? doc.error.reason : String(doc.error)}</p>}
      {diff && (
        <div className="flex flex-col gap-3">
          {patch.isPending && <p className="text-sm text-muted">Đang tải…</p>}
          {patch.isError && (
            <p className={`${PILL} ${ERROR_TINT}`}>{patch.error instanceof ApiError ? patch.error.reason : String(patch.error)}</p>
          )}
          {patch.isSuccess && parsed.head && (
            <pre className="whitespace-pre-wrap rounded-xl bg-bg p-3 text-xs text-muted">{parsed.head}</pre>
          )}
          {patch.isSuccess && parsed.files.length === 0 && !parsed.head && <p className="text-muted">Không có thay đổi</p>}
          {patch.isSuccess && parsed.files.length > 0 && (
            <Suspense fallback={<p className="text-sm text-muted">Đang tải…</p>}>
              {parsed.files.map((fileDiff) => (
                <FileDiff key={fileDiff.path} chunk={fileDiff} layout="side-by-side" />
              ))}
            </Suspense>
          )}
        </div>
      )}
      {/* One <Markdown> in a conditional layout: toggling wide must not remount the diagrams. */}
      {doc.isSuccess && !diff && (
        <div className={showToc ? 'grid grid-cols-[240px_minmax(0,1fr)] gap-6' : undefined}>
          {showToc && (
            <nav aria-label="Mục lục" className="sticky top-0 max-h-[calc(100vh-10rem)] overflow-auto pr-3">
              <ul className="text-sm">
                {toc.map((heading) => {
                  const isActive = heading.id === activeHeadingId;
                  return (
                    <li key={heading.id} className={heading.level === 3 ? 'pl-4' : undefined}>
                      <button
                        type="button"
                        aria-current={isActive ? 'location' : undefined}
                        onClick={() => {
                          markdownRef.current?.revealDetails();
                          document.getElementById(heading.id)?.scrollIntoView({ block: 'start' });
                        }}
                        className={`w-full rounded-lg px-2 py-1 text-left hover:bg-chip hover:text-text ${isActive ? 'bg-chip font-semibold text-text' : 'text-muted'}`}
                      >
                        {heading.text}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}
          {/* min-w-0: a wide table scrolls inside the grid column instead of pushing it wider. */}
          <div className="min-w-0" ref={docRef}>
            {history && <DecisionPanel docKey={key} file={file} />}
            <Markdown ref={markdownRef} source={doc.data} />
          </div>
        </div>
      )}
    </article>
  );
}
