import {
  type ComponentPropsWithoutRef,
  forwardRef,
  memo,
  type ReactNode,
  startTransition,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { defaultTranslations, type MermaidErrorComponentProps, Streamdown } from 'streamdown';
import { AlertBlockquote } from './Alert';
import { lowlightPlugin } from './highlight';
import { mermaidPlugin } from './mermaid-plugin';
import { outline } from './sections';

// Prose is capped to a readable measure; tables, code and diagrams keep the full width.
const PROSE_MAX = '[&_p]:max-w-[80ch] [&_li]:max-w-[80ch] [&_h3]:max-w-[80ch] [&_h4]:max-w-[80ch] [&_h5]:max-w-[80ch] [&_h6]:max-w-[80ch]';
const LIST = 'my-2 pl-5 [&>li]:my-0.5 [&_li>p]:my-0 [&_ul]:my-1 [&_ol]:my-1 [&_ul]:list-[circle]';
// Table width and the nowrap first column live on the container; the header cells keep their own sticky look.
const TABLE = '[&_table]:w-full [&_table]:border-collapse [&_table]:text-sm [&_tr>*:first-child]:whitespace-nowrap';
const CONTROLS = {
  table: { copy: true, download: false, fullscreen: true },
  code: { copy: true, download: false },
  mermaid: { copy: true, download: false, fullscreen: true, panZoom: true },
};
// Streamdown's own labels are English; the controls the doc enables get Vietnamese ones.
const TRANSLATIONS = {
  ...defaultTranslations,
  viewFullscreen: 'Phóng to',
  exitFullscreen: 'Thu nhỏ',
  zoomIn: 'Phóng to sơ đồ +',
  zoomOut: 'Thu nhỏ sơ đồ −',
  resetView: 'Về kích thước gốc',
  copyCode: 'Sao chép code',
  copyTable: 'Sao chép bảng',
  copied: 'Đã sao chép',
  close: 'Đóng',
  errorMermaid: 'Sơ đồ lỗi',
  mermaidAriaLabel: 'Sơ đồ',
};

// Only http(s) links are clickable. Anything else (javascript:, relative paths) is shown as plain text.
function Link({ href, children }: { href?: string; children?: ReactNode }) {
  if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline">
      {children}
    </a>
  );
}

// Images are never loaded: an agent doc must not reach arbitrary URLs. The alt text and the URL are shown instead,
// the URL as a link under the same rule as Link.
function Image({ src, alt }: ComponentPropsWithoutRef<'img'>) {
  return (
    <span className="text-muted">
      {alt && <span>{alt} </span>}
      <Link href={src}>{src}</Link>
    </span>
  );
}

// A broken diagram shows the parse error and its source, never as live HTML.
function MermaidError({ error, chart }: MermaidErrorComponentProps) {
  return (
    <div role="alert" className="my-3 rounded-md border border-danger p-3 text-sm text-danger">
      <p>{`Sơ đồ lỗi: ${error}`}</p>
      <pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs text-text">{chart}</pre>
    </div>
  );
}

// The fullscreen overlays must live inside the Radix dialog; outside it Radix makes the page inert.
function portalTarget(): HTMLElement | null {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  return dialogs[dialogs.length - 1] ?? null;
}

// Raw HTML is shown as text: an empty `rehypePlugins` drops Streamdown's rehype-raw.
const components = {
  a: Link,
  img: Image,
  // Only inline code takes the chip look; block code keeps Streamdown's own UI (copy button, line numbers).
  inlineCode: ({ children }: ComponentPropsWithoutRef<'code'>) => (
    <code className="rounded bg-chip px-1 text-[0.9em]">{children}</code>
  ),
  h4: ({ children }: ComponentPropsWithoutRef<'h4'>) => <h6 className="mt-3 mb-1 text-sm font-semibold">{children}</h6>,
  p: ({ children }: ComponentPropsWithoutRef<'p'>) => <p className="my-2">{children}</p>,
  ul: ({ children }: ComponentPropsWithoutRef<'ul'>) => <ul className={`${LIST} list-disc`}>{children}</ul>,
  ol: ({ children }: ComponentPropsWithoutRef<'ol'>) => <ol className={`${LIST} list-decimal`}>{children}</ol>,
  blockquote: AlertBlockquote,
  hr: () => <hr className="my-5 border-line" />,
  th: ({ children }: ComponentPropsWithoutRef<'th'>) => (
    <th className="sticky top-0 border border-line bg-panel px-3 py-1.5 text-left align-top font-semibold">{children}</th>
  ),
  td: ({ children }: ComponentPropsWithoutRef<'td'>) => <td className="border border-line px-3 py-1.5 align-top">{children}</td>,
};

// h1–h3 take their ids from the full document's heading list, in order, so TOC links resolve.
// The tags sit one level lower than the markdown (h1 → h3): the dialog's h2 is above the doc, so the outline stays in order.
function sectionComponents(ids: string[]) {
  let next = 0;
  const takeId = () => ids[next++];
  return {
    ...components,
    h1: ({ children }: ComponentPropsWithoutRef<'h1'>) => (
      <h3 id={takeId()} className="mt-5 mb-2 text-[17px] font-bold">
        {children}
      </h3>
    ),
    h2: ({ children }: ComponentPropsWithoutRef<'h2'>) => (
      <h4 id={takeId()} className="mt-5 mb-2 text-[15px] font-bold">
        {children}
      </h4>
    ),
    h3: ({ children }: ComponentPropsWithoutRef<'h3'>) => (
      <h5 id={takeId()} className="mt-4 mb-1.5 text-sm font-bold">
        {children}
      </h5>
    ),
  };
}

// Long docs render in pieces: the first ~2 KB at once, then ~16 KB per idle callback, so the first paint stays
// short. Each section is its own memoised Streamdown, so sections already shown are not re-rendered.
// Kept small: at CPU x6 a 8 KB first batch took ~320 ms of the cold open.
const FIRST_BYTES = 2 * 1024;
const BATCH_BYTES = 16 * 1024;

// End index (exclusive) of the sections from `from` that together reach `budget` characters. Always at least one.
function sectionsUpTo(sections: string[], from: number, budget: number): number {
  let end = from;
  let total = 0;
  while (end < sections.length && (end === from || total < budget)) {
    total += (sections[end] ?? '').length;
    end += 1;
  }
  return end;
}

// Runs `fn` when the browser is idle (setTimeout 0 where requestIdleCallback is missing). Returns a cancel function.
function whenIdle(fn: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(fn);
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(fn, 0);
  return () => clearTimeout(id);
}

const Section = memo(function Section({ text, ids }: { text: string; ids: string[] }) {
  return (
    <Streamdown
      // Streamdown zeroes its first child's top margin, and a section starts at its heading: the gap goes here.
      className="mt-5"
      mode="static"
      rehypePlugins={[]}
      components={sectionComponents(ids)}
      plugins={{ mermaid: mermaidPlugin, code: lowlightPlugin }}
      mermaid={{ errorComponent: MermaidError }}
      controls={CONTROLS}
      portal={portalTarget}
      translations={TRANSLATIONS}
      // Tables show in full like the prose; the page scrolls, not a 300 px box (Streamdown default).
      tableMaxHeight={0}
    >
      {text}
    </Streamdown>
  );
});

export interface MarkdownHandle {
  // The TOC must open the collapsed details before it can scroll to a heading inside them.
  revealDetails: () => void;
}

// Markdown of an agent doc. GFM (tables, task lists, strikethrough) on; raw HTML and unsafe links are never active.
export const Markdown = memo(
  forwardRef<MarkdownHandle, { source: string }>(function Markdown({ source }, ref) {
    const { sections, sectionIds, detailsFrom, detailsCount } = useMemo(() => {
      // One heading list for the whole doc keeps duplicate ids stable across sections.
      const { sections, headings, counts, detailsFrom, detailsCount } = outline(source);
      let from = 0;
      const sectionIds = counts.map((count) => {
        const ids = headings.slice(from, from + count).map((heading) => heading.id);
        from += count;
        return ids;
      });
      return { sections, sectionIds, detailsFrom, detailsCount };
    }, [source]);
    const detailsId = useId();
    // `open` belongs to one source: another version starts closed again.
    const [details, setDetails] = useState({ source, open: false });
    const open = details.source === source && details.open;
    const setOpen = (value: boolean) => setDetails({ source, open: value });
    useImperativeHandle(
      ref,
      () => ({
        revealDetails: () => {
          if (detailsFrom !== null) flushSync(() => setDetails({ source, open: true }));
        },
      }),
      [detailsFrom, source],
    );

    // Closed details are the render limit; opening them renders the rest at once, so a TOC click finds its heading in
    // the same tick.
    const limit = detailsFrom !== null && !open ? detailsFrom : sections.length;
    const firstEnd = Math.min(sectionsUpTo(sections, 0, FIRST_BYTES), limit);
    // `progress` belongs to one source: after the source changes, the first batch is shown until new batches arrive.
    const [progress, setProgress] = useState({ source, end: firstEnd });
    const visibleEnd = open ? sections.length : Math.min(progress.source === source ? progress.end : firstEnd, limit);
    const prefixEnd = detailsFrom !== null ? Math.min(visibleEnd, detailsFrom) : visibleEnd;

    useEffect(() => {
      if (open) return;
      let cancelled = false;
      let cancelPending: (() => void) | undefined;
      const step = (from: number) => {
        if (cancelled || from >= limit) return;
        const to = Math.min(sectionsUpTo(sections, from, BATCH_BYTES), limit);
        startTransition(() => setProgress({ source, end: to }));
        cancelPending = whenIdle(() => step(to));
      };
      if (firstEnd < limit) cancelPending = whenIdle(() => step(firstEnd));
      return () => {
        cancelled = true;
        cancelPending?.();
      };
    }, [sections, source, firstEnd, limit, open]);

    return (
      <div className={`doc-md text-sm leading-relaxed ${PROSE_MAX} ${TABLE} [&>:first-child]:mt-0`}>
        {sections.slice(0, prefixEnd).map((text, i) => (
          // Sections only ever append, so the index is a stable key.
          // biome-ignore lint/suspicious/noArrayIndexKey: append-only list
          <Section key={i} text={text} ids={sectionIds[i] ?? []} />
        ))}
        {detailsFrom !== null && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen(!open)}
            className="my-3 min-h-8 rounded-lg bg-chip px-3 text-xs font-semibold text-text hover:bg-line"
          >
            {open ? 'Ẩn chi tiết' : detailsCount > 0 ? `Xem chi tiết (${detailsCount} mục)` : 'Xem chi tiết'}
          </button>
        )}
        {detailsFrom !== null && open && (
          <div id={detailsId}>
            {sections.slice(detailsFrom).map((text, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: append-only list
              <Section key={detailsFrom + i} text={text} ids={sectionIds[detailsFrom + i] ?? []} />
            ))}
          </div>
        )}
      </div>
    );
  }),
);
