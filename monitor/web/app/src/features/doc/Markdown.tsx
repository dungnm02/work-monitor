import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import type { ExtraProps } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Mermaid } from './Mermaid';

type CodeProps = ComponentPropsWithoutRef<'code'> & ExtraProps;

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
  code({ className, children, node: _node, ...rest }: CodeProps) {
    if (isMermaid(className)) return <Mermaid code={String(children).replace(/\n$/, '')} />;
    return (
      <code className={`rounded bg-chip px-1 text-[0.9em] ${className ?? ''}`} {...rest}>
        {children}
      </code>
    );
  },
  // A mermaid block is a div, so it must not sit inside the <pre> react-markdown adds around code.
  pre({ node, children, ...rest }: ComponentPropsWithoutRef<'pre'> & ExtraProps) {
    const first = node?.children[0];
    if (first?.type === 'element' && isMermaidNode(first.properties?.className)) return <>{children}</>;
    return (
      <pre className="my-3 overflow-auto rounded-md bg-chip p-3 text-xs" {...rest}>
        {children}
      </pre>
    );
  },
  table: ({ children }: ComponentPropsWithoutRef<'table'>) => (
    <div className="my-3 overflow-auto">
      <table className="border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }: ComponentPropsWithoutRef<'th'>) => (
    <th className="border border-line px-2 py-1 text-left font-semibold">{children}</th>
  ),
  td: ({ children }: ComponentPropsWithoutRef<'td'>) => <td className="border border-line px-2 py-1">{children}</td>,
};

function isMermaidNode(className: unknown): boolean {
  const list = Array.isArray(className) ? className.map(String) : [String(className ?? '')];
  return list.some((c) => c === 'language-mermaid');
}

// Markdown of an agent doc. GFM (tables, task lists, strikethrough) on; raw HTML and unsafe links are never active.
export function Markdown({ source }: { source: string }) {
  return (
    <div className="doc-md text-sm leading-relaxed">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
}
