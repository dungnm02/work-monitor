import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { Check, Info, Person, Warning } from '../../app/icons';

export type AlertKind = 'IMPORTANT' | 'WARNING' | 'NOTE' | 'TIP';

interface AlertStyle {
  label: string;
  icon: typeof Warning;
  // The left border takes the ink colour too: colour is never the only signal (docs/14 §3).
  tone: string;
}

const ALERTS: Record<AlertKind, AlertStyle> = {
  IMPORTANT: { label: 'Cần bạn quyết', icon: Person, tone: 'bg-you text-you-line border-you-line' },
  WARNING: { label: 'Rủi ro', icon: Warning, tone: 'bg-danger-soft text-danger border-danger' },
  NOTE: { label: 'Giả định', icon: Info, tone: 'bg-chip text-text border-text' },
  TIP: { label: 'Đã xong', icon: Check, tone: 'bg-done text-done-ink border-done-ink' },
};

const MARKER = /^\s*\[!(IMPORTANT|WARNING|NOTE|TIP)\]\s*/i;

// The first non-empty text of the quote must start with `[!KIND]`; the marker is cut out of the tree and the rest
// is the alert body. A marker deeper in the quote (or an unknown kind) leaves the blockquote untouched.
export function alertOf(children: ReactNode): { kind: AlertKind; body: ReactNode } | null {
  let kind: AlertKind | null = null;
  let started = false;

  const walk = (node: ReactNode): ReactNode => {
    if (kind !== null) return node;
    if (typeof node === 'string') {
      if (started) return node;
      const match = node.match(MARKER);
      if (match?.[1]) {
        kind = match[1].toUpperCase() as AlertKind;
        return node.slice(match[0].length);
      }
      if (node.trim() !== '') started = true;
      return node;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (isValidElement(node)) {
      const element = node as ReactElement<{ children?: ReactNode }>;
      return cloneElement(element, { ...element.props, children: walk(element.props.children) });
    }
    return node;
  };

  const body = walk(children);
  return kind === null ? null : { kind, body };
}

export function Alert({ kind, children }: { kind: AlertKind; children: ReactNode }) {
  const { label, icon: Icon, tone } = ALERTS[kind];
  return (
    <div role="note" aria-label={label} className={`my-3 rounded-r-md border-l-4 px-3 py-2 ${tone}`}>
      <p className="flex items-center gap-1.5 text-xs font-semibold">
        <Icon className="h-4 w-4" />
        {label}
      </p>
      <div className="[&>p:first-child]:mt-1 [&>p:last-child]:mb-0">{children}</div>
    </div>
  );
}

// Keeps the marker check out of the blockquote JSX: a plain quote must render exactly as before.
export function AlertBlockquote({ children }: { children?: ReactNode }) {
  const alert = alertOf(Children.toArray(children));
  if (alert) return <Alert kind={alert.kind}>{alert.body}</Alert>;
  return <blockquote className="my-3 border-l-4 border-line pl-3 text-muted">{children}</blockquote>;
}
