import type { Card } from '@work-monitor/shared';
import { useDialogActions } from '../app/dialog';
import { CHIP } from '../app/ui';
import { safeHttpUrl } from './format';

const DOC_CLASS = `${CHIP} max-w-[160px] truncate bg-chip text-muted hover:underline`;
// Doc chips: a soft tinted pill; the text is the doc's label. min-w-0 shrink keeps it inside the card's wrapper.
const DOC_BUTTON = `${CHIP} min-w-0 shrink max-w-[160px] bg-chip text-text hover:underline`;
const OPEN_ORIGINAL = `${CHIP} bg-chip text-muted hover:underline`;

// Agent docs open in the doc dialog (📄). Jira / Confluence links open in a new tab (📘), http(s) only.
// Cached task context (source 'context') opens in the doc dialog too; its page keeps a ↗ to the original and a failed page shows ⚠.
// `limit` shows the first docs and a "+N" chip for the rest, which opens the drawer's Tài liệu tab.
export function DocLinks({ card, limit }: { card: Card; limit?: number }) {
  const { open } = useDialogActions();
  if (!card.docs.length) return null;
  const shown = limit === undefined ? card.docs : card.docs.slice(0, limit);
  const hiddenCount = card.docs.length - shown.length;
  const firstFile = card.docs.map((d) => (typeof d.file === 'string' ? d.file : null)).find((f) => f !== null);
  return (
    <div className="flex flex-wrap gap-1.5">
      {shown.map((d) => {
        const file = typeof d.file === 'string' ? d.file : null;
        if (file) {
          if (d.source !== 'context') {
            // A stale doc keeps its single chip; ⚠ and the tooltip carry the reason (docs/09 §3).
            const stale = typeof d.stale === 'string' ? d.stale : null;
            return (
              <button
                key={`f:${file}`}
                type="button"
                className={DOC_BUTTON}
                title={stale ?? file}
                onClick={() => open({ kind: 'doc', key: card.key, file })}
              >
                <span className="truncate">{`${stale !== null ? '⚠' : '📄'} ${d.label || file}`}</span>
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
            <span key={`f:${file}`} className="inline-flex min-w-0 max-w-full flex-nowrap items-center gap-0.5">
              {button}
              <a
                className={OPEN_ORIGINAL}
                href={original}
                target="_blank"
                rel="noopener noreferrer"
                draggable={false}
                title={original}
                aria-label={`Mở trang gốc: ${d.label}`}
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
      {hiddenCount > 0 && (
        <button
          type="button"
          className={DOC_BUTTON}
          onClick={() => open(firstFile ? { kind: 'doc', key: card.key, file: firstFile } : { kind: 'card', key: card.key })}
        >
          {`+${hiddenCount} tài liệu`}
        </button>
      )}
    </div>
  );
}
