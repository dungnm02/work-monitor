import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { getText } from '../../api/client';
import type { DialogProps } from '../../app/dialog';

// Estimate report: loaded for this dialog only, then copied to the clipboard. The text stays visible in a
// selectable <pre> so it can still be copied by hand when the clipboard is blocked.
export function ReportDialog(_: DialogProps<'report'>) {
  const query = useQuery({
    queryKey: ['report'],
    queryFn: ({ signal }) => getText('/api/report', signal),
  });
  const text = query.data;
  // null: no copy attempt finished yet.
  const [copied, setCopied] = useState<boolean | null>(null);

  useEffect(() => {
    if (text === undefined) return;
    // A late result is dropped when the dialog closed (the effect cleanup flips `active`).
    let active = true;
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => {
          if (active) setCopied(true);
        },
        () => {
          if (active) setCopied(false);
        },
      );
    return () => {
      active = false;
    };
  }, [text]);

  const title =
    copied === null
      ? '📋 Báo cáo estimate'
      : copied
        ? '📋 Báo cáo estimate (đã copy)'
        : '📋 Báo cáo estimate (chưa copy được — chọn và copy tay)';
  const body = text ?? (query.error ? query.error.message : 'Đang tải…');

  return (
    <div className="flex max-h-[90vh] flex-col gap-3 p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      <pre className="select-text overflow-auto whitespace-pre-wrap rounded-md bg-chip p-3 font-mono text-xs leading-relaxed">{body}</pre>
    </div>
  );
}
