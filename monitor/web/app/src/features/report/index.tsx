import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { getText } from '../../api/client';
import { CloseButton } from '../../app/CloseButton';
import { type DialogProps, useDialogActions } from '../../app/dialog';
import { Report } from '../../app/icons';

// Estimate report: loaded for this dialog only, then copied to the clipboard. The text stays visible in a
// selectable <pre> so it can still be copied by hand when the clipboard is blocked.
export function ReportDialog(_: DialogProps<'report'>) {
  const { close } = useDialogActions();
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
    copied === null ? 'Báo cáo estimate' : copied ? 'Báo cáo estimate (đã copy)' : 'Báo cáo estimate (chưa copy được — chọn và copy tay)';
  const body = text ?? (query.error ? query.error.message : 'Đang tải…');

  return (
    <div className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-3">
        <h2 className="flex flex-1 items-center gap-2 text-[17px] font-bold">
          <Report className="h-5 w-5" />
          {title}
        </h2>
        <CloseButton onClick={close} />
      </div>
      <pre className="select-text overflow-auto whitespace-pre-wrap rounded-xl bg-bg p-3 font-mono text-xs leading-relaxed">{body}</pre>
    </div>
  );
}
