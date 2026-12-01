import type { Card } from '@work-monitor/shared';
import { useDialogActions } from '../app/dialog';
import { safeHttpUrl } from './format';

const DOC_CLASS = 'max-w-[140px] truncate rounded-md px-1.5 py-px text-[11px] text-muted hover:bg-chip hover:underline';
// Doc buttons are 32 px high, as on the old board (a native button keeps its min-height there).
const DOC_BUTTON = 'inline-flex min-h-8 max-w-[140px] items-center rounded-md px-1.5 text-[11px] text-muted hover:bg-chip hover:underline';
const OPEN_ORIGINAL = 'inline-flex min-h-8 items-center rounded-md px-1 text-[11px] text-muted hover:bg-chip hover:underline';

// Agent docs open in the doc dialog (📄). Jira / Confluence links open in a new tab (📘), http(s) only.
// Cached task context (source 'context') opens in the doc dialog too; its page keeps a ↗ to the original and a failed page shows ⚠.
export function DocLinks({ card }: { card: Card }) {
  const { open } = useDialogActions();
  if (!card.docs.length) return null;
  return (
    <div className="mb-1 flex flex-wrap gap-1">
      {card.docs.map((d) => {
        const file = typeof d.file === 'string' ? d.file : null;
        if (file) {
          if (d.source !== 'context') {
            return (
              <button
                key={`f:${file}`}
                type="button"
                className={DOC_BUTTON}
                title={file}
                onClick={() => open({ kind: 'doc', key: card.key, file })}
              >
                <span className="truncate">{`📄 ${d.label || file}`}</span>
              </button>
            );
          }
          const failed = typeof d.error === 'string' ? d.error : null;
          const original = safeHttpUrl(d.href);
          const button = (
            <button type="button" className={DOC_BUTTON} title={failed ?? file} onClick={() => open({ kind: 'doc', key: card.key, file })}>
              <span className="truncate">{failed !== null ? `⚠ ${d.label || file}` : `📄 ${d.label || file}`}</span>
            </button>
          );
          if (!original) return <span key={`f:${file}`}>{button}</span>;
          return (
            <span key={`f:${file}`} className="inline-flex items-center">
              {button}
              <a
                className={OPEN_ORIGINAL}
                href={original}
                target="_blank"
                rel="noopener noreferrer"
                draggable={false}
                title={original}
                aria-label="Mở trang gốc"
              >
                ↗
              </a>
            </span>
          );
        }
        const href = safeHttpUrl(d.href);
        if (!href) return null;
        return (
          <a
            key={`l:${d.label}:${href}`}
            className={DOC_CLASS}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            draggable={false}
            title={href}
          >
            {`📘 ${d.label} ↗`}
          </a>
        );
      })}
    </div>
  );
}
