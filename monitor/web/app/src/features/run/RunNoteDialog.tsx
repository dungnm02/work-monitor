import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';

export interface RunRequest {
  key: string;
  action: string;
  session?: 'new';
}

// Note for the agent before a run (the old board used window.prompt). Mounted only while a request is open, so
// each open starts with an empty note.
export function RunNoteDialog({
  request,
  onClose,
  onSubmit,
}: {
  request: RunRequest | null;
  onClose: () => void;
  onSubmit: (note: string) => void;
}) {
  return (
    <Dialog.Root
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-black/40" />
        {request && (
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed left-1/2 top-1/2 z-40 w-[min(480px,94vw)] -translate-x-1/2 -translate-y-1/2 rounded-lg bg-panel p-5 text-text shadow-xl"
          >
            <NoteForm request={request} onClose={onClose} onSubmit={onSubmit} />
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function NoteForm({ request, onClose, onSubmit }: { request: RunRequest; onClose: () => void; onSubmit: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(note);
      }}
    >
      <Dialog.Title className="text-sm font-semibold">
        {`${request.key} · ${request.action}${request.session === 'new' ? ' · phiên mới' : ''}`}
      </Dialog.Title>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Ghi chú cho agent (link tài liệu, phương án đã chọn…). Có thể bỏ trống:
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={4000}
          rows={5}
          className="rounded-md border border-line bg-panel p-2 font-sans text-sm text-text"
        />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-chip">
          Huỷ
        </button>
        <button type="submit" className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-on-accent">
          Chạy
        </button>
      </div>
    </form>
  );
}
