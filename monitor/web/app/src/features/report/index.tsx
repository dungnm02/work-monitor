import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { getText } from '../../api/client';
import { CloseButton } from '../../app/CloseButton';
import { type DialogProps, useDialogActions } from '../../app/dialog';
import { Report } from '../../app/icons';
import { BTN_PRIMARY, DIALOG_HEAD } from '../../app/ui';

// Resolves true when the text reached the clipboard; a missing or refused clipboard resolves false.
function copyText(text: string): Promise<boolean> {
  return Promise.resolve()
    .then(() => navigator.clipboard.writeText(text))
    .then(
      () => true,
      () => false,
    );
}

// Estimate report: loaded for this dialog only, then copied to the clipboard. The text stays visible in a
// selectable <pre> so it can still be copied by hand when the clipboard is blocked. The Copy button copies it again.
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
    void copyText(text).then((ok) => {
      if (active) setCopied(ok);
    });
    return () => {
      active = false;
    };
  }, [text]);

  const copyAgain = () => {
    if (text !== undefined) void copyText(text).then(setCopied);
  };
  const status = copied === null ? '' : copied ? 'Đã copy vào clipboard' : 'Chưa copy được — chọn và copy tay';
  const body = text ?? (query.error ? query.error.message : 'Đang tải…');

  return (
    <div className="flex flex-col gap-3 p-5">
      {/* The dialog's name (Dialog.Title in DialogHost) is the heading; this is the visible title only. */}
      <div className={DIALOG_HEAD}>
        <div className="flex flex-1 items-center gap-2 text-[17px] font-bold">
          <Report className="h-5 w-5" />
          Báo cáo estimate
        </div>
        <button type="button" disabled={text === undefined} onClick={copyAgain} className={BTN_PRIMARY}>
          Copy
        </button>
        <CloseButton onClick={close} />
      </div>
      <p role="status" className="text-xs text-muted">
        {status}
      </p>
      <pre
        className={`select-text overflow-auto whitespace-pre-wrap rounded-xl bg-bg p-3 font-mono text-xs leading-relaxed ${query.error ? 'text-danger' : ''}`}
      >
        {body}
      </pre>
    </div>
  );
}
