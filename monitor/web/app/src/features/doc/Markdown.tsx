import { type ComponentPropsWithoutRef, memo, type ReactNode, startTransition, useEffect, useMemo, useState } from 'react';
import type { ExtraProps } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Mermaid } from './Mermaid';
import { headings, splitSections } from './sections';
import { ZoomButton, ZoomDialog } from './Zoom';

type CodeProps = ComponentPropsWithoutRef<'code'> & ExtraProps;

// Prose is capped to a readable measure; tables, code and diagrams keep the full width.
const PROSE_MAX = '[&_p]:max-w-[80ch] [&_li]:max-w-[80ch] [&_h3]:max-w-[80ch] [&_h4]:max-w-[80ch] [&_h5]:max-w-[80ch] [&_h6]:max-w-[80ch]';
const LIST = 'my-2 pl-5 [&>li]:my-0.5 [&_li>p]:my-0 [&_ul]:my-1 [&_ol]:my-1 [&_ul]:list-[circle]';
// The table is full width; the first column stays on one line so a row label does not wrap.
const TABLE = 'w-full border-collapse text-sm [&_tr>*:first-child]:whitespace-nowrap';

function isMermaid(className: string | undefined): boolean {
  return /(^|\s)language-mermaid(\s|$)/.test(className ?? '');
}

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
function Image({ src, alt }: ComponentPropsWithoutRef<'img'> & ExtraProps) {
  return (
    <span className="text-muted">
      {alt && <span>{alt} </span>}
      <Link href={src}>{src}</Link>
    </span>
  );
}

// Raw HTML is not rendered (no rehype-raw): react-markdown shows it as text.
const components = {
  a: Link,
  img: Image,
  h4: ({ children }: ComponentPropsWithoutRef<'h4'>) => <h6 className="mt-3 mb-1 text-sm font-semibold">{children}</h6>,
  p: ({ children }: ComponentPropsWithoutRef<'p'>) => <p className="my-2">{children}</p>,
  ul: ({ children }: ComponentPropsWithoutRef<'ul'>) => <ul className={`${LIST} list-disc`}>{children}</ul>,
  ol: ({ children }: ComponentPropsWithoutRef<'ol'>) => <ol className={`${LIST} list-decimal`}>{children}</ol>,
  blockquote: ({ children }: ComponentPropsWithoutRef<'blockquote'>) => (
    <blockquote className="my-3 border-l-4 border-line pl-3 text-muted">{children}</blockquote>
  ),
  hr: () => <hr className="my-5 border-line" />,
  code({ className, children, node: _node, ...rest }: CodeProps) {
    if (isMermaid(className)) return <Mermaid code={String(children).replace(/\n$/, '')} />;
    return (
      <code className={`rounded bg-chip px-1 text-[0.9em] ${className ?? ''}`} {...rest}>
        {children}
      </code>
    );
  },
  // A mermaid block is a div, so it must not sit inside the <pre> react-markdown adds around code.
  // The <code> inside a <pre> is a block, not an inline chip: it drops the chip padding, fill and smaller font.
  pre({ node, children, ...rest }: ComponentPropsWithoutRef<'pre'> & ExtraProps) {
    const first = node?.children[0];
    if (first?.type === 'element' && isMermaidNode(first.properties?.className)) return <>{children}</>;
    return (
      <pre
        className="my-3 overflow-auto rounded-xl bg-bg p-3 text-xs [&>code]:rounded-none [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-[1em]"
        {...rest}
      >
        {children}
      </pre>
    );
  },
  table: TableBlock,
  th: ({ children }: ComponentPropsWithoutRef<'th'>) => (
    <th className="sticky top-0 border border-line bg-panel px-3 py-1.5 text-left align-top font-semibold">{children}</th>
  ),
  td: ({ children }: ComponentPropsWithoutRef<'td'>) => <td className="border border-line px-3 py-1.5 align-top">{children}</td>,
};

// A table with a ⤢ button; the nested dialog repeats it at full width, with the sticky header.
// The top row is reserved for the ⤢ button so it never covers a header cell.
function TableBlock({ children }: ComponentPropsWithoutRef<'table'>) {
  const [zoomed, setZoomed] = useState(false);
  return (
    <div className="relative my-3 pt-8">
      <ZoomButton kind="bảng" onClick={() => setZoomed(true)} />
      <div className="overflow-auto">
        <table className={TABLE}>{children}</table>
      </div>
      <ZoomDialog open={zoomed} onOpenChange={setZoomed} title="Bảng">
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <table className={TABLE}>{children}</table>
        </div>
      </ZoomDialog>
    </div>
  );
}

// h1–h3 take their ids from the full document's heading list, in order, so TOC links resolve. `headings()` sees only
// ATX headings: a setext heading or one inside a quote/list (react-markdown still draws those) shifts the ids after it.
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

function isMermaidNode(className: unknown): boolean {
  const list = Array.isArray(className) ? className.map(String) : [String(className ?? '')];
  return list.some((c) => c === 'language-mermaid');
}

// Long docs render in pieces: the first ~8 KB at once, then ~16 KB per idle callback, so the first paint stays
// short. Each section is its own memoised ReactMarkdown, so sections already shown are not re-rendered.
const FIRST_BYTES = 8 * 1024;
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
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={sectionComponents(ids)}>
      {text}
    </ReactMarkdown>
  );
});

// Markdown of an agent doc. GFM (tables, task lists, strikethrough) on; raw HTML and unsafe links are never active.
export function Markdown({ source }: { source: string }) {
  const { sections, sectionIds } = useMemo(() => {
    const sections = splitSections(source);
    // One heading list for the whole doc keeps duplicate ids stable across sections.
    const all = headings(source);
    let from = 0;
    const sectionIds = sections.map((text) => {
      const count = headings(text).length;
      const ids = all.slice(from, from + count).map((heading) => heading.id);
      from += count;
      return ids;
    });
    return { sections, sectionIds };
  }, [source]);
  const firstEnd = sectionsUpTo(sections, 0, FIRST_BYTES);
  // `progress` belongs to one source: after the source changes, the first batch is shown until new batches arrive.
  const [progress, setProgress] = useState({ source, end: firstEnd });
  const end = progress.source === source ? progress.end : firstEnd;

  useEffect(() => {
    let cancelled = false;
    let cancelPending: (() => void) | undefined;
    const step = (from: number) => {
      if (cancelled || from >= sections.length) return;
      const to = sectionsUpTo(sections, from, BATCH_BYTES);
      startTransition(() => setProgress({ source, end: to }));
      cancelPending = whenIdle(() => step(to));
    };
    if (firstEnd < sections.length) cancelPending = whenIdle(() => step(firstEnd));
    return () => {
      cancelled = true;
      cancelPending?.();
    };
  }, [sections, source, firstEnd]);

  return (
    <div className={`doc-md text-sm leading-relaxed ${PROSE_MAX} [&>:first-child]:mt-0`}>
      {sections.slice(0, end).map((text, i) => (
        // Sections only ever append, so the index is a stable key.
        // biome-ignore lint/suspicious/noArrayIndexKey: append-only list
        <Section key={i} text={text} ids={sectionIds[i] ?? []} />
      ))}
    </div>
  );
}
