import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useState } from 'react';
import { getJson } from '../../api/client';
import { CloseButton } from '../../app/CloseButton';
import { Play } from '../../app/icons';
import { BTN_GHOST, BTN_PRIMARY, OVERLAY } from '../../app/ui';

const BRANCH_LIST_ID = 'pr-branch-options';

// Branches on origin that name the reviewed task: one is filled in, several become datalist suggestions.
interface BranchReply {
  branches: string[];
  error: string | null;
}

export interface RunRequest {
  key: string;
  action: string;
  session?: 'new';
}

// Note for the agent before a run (the old board used window.prompt). Mounted only while a request is open, so
// each open starts with an empty note.
export function RunNoteDialog({
  request,
  branchRequired,
  onClose,
  onSubmit,
}: {
  request: RunRequest | null;
  branchRequired: boolean;
  onClose: () => void;
  onSubmit: (note: string, branch?: string) => void;
}) {
  return (
    <Dialog.Root
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={`${OVERLAY} z-50`} />
        {request && (
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed left-1/2 top-1/2 z-50 w-[min(480px,94vw)] -translate-x-1/2 -translate-y-1/2 rounded-[20px] border border-line bg-panel p-5 text-text shadow-card"
          >
            <NoteForm request={request} branchRequired={branchRequired} onClose={onClose} onSubmit={onSubmit} />
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function NoteForm({
  request,
  branchRequired,
  onClose,
  onSubmit,
}: {
  request: RunRequest;
  branchRequired: boolean;
  onClose: () => void;
  onSubmit: (note: string, branch?: string) => void;
}) {
  const [note, setNote] = useState('');
  const [branch, setBranch] = useState('');
  const [branchOptions, setBranchOptions] = useState<string[]>([]);
  const [branchError, setBranchError] = useState<string | null>(null);
  useEffect(() => {
    if (!branchRequired) return;
    let alive = true;
    getJson<BranchReply>(`/api/pr-branches?key=${encodeURIComponent(request.key)}`)
      .then(({ branches, error }) => {
        if (!alive) return;
        if (error) {
          setBranchError(error);
          return;
        }
        setBranchOptions(branches.length > 1 ? branches : []);
        const only = branches[0];
        if (branches.length === 1 && only) setBranch((current) => current || only);
      })
      .catch((e: unknown) => {
        if (alive) setBranchError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [branchRequired, request.key]);
  const isBranchMissing = branchRequired && branch.trim() === '';
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (isBranchMissing) return;
        onSubmit(note, branchRequired ? branch.trim() : undefined);
      }}
    >
      <div className="flex items-center gap-3">
        <Dialog.Title className="flex-1 text-[17px] font-bold">
          {`${request.key} · ${request.action}${request.session === 'new' ? ' · phiên mới' : ''}`}
        </Dialog.Title>
        <CloseButton onClick={onClose} />
      </div>
      {branchRequired && (
        <label className="flex flex-col gap-1.5 text-xs text-muted">
          Nhánh PR
          <input
            type="text"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            maxLength={200}
            required
            list={branchOptions.length > 1 ? BRANCH_LIST_ID : undefined}
            className="text-sm text-text"
          />
          {branchOptions.length > 1 && (
            <datalist id={BRANCH_LIST_ID}>
              {branchOptions.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          )}
        </label>
      )}
      {branchError && <span className="-mt-2 text-[11px] text-muted">{branchError}</span>}
      <label className="flex flex-col gap-1.5 text-xs text-muted">
        Ghi chú cho agent (link tài liệu, phương án đã chọn…). Có thể bỏ trống:
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} rows={5} className="text-sm text-text" />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={BTN_GHOST}>
          Huỷ
        </button>
        <button type="submit" disabled={isBranchMissing} className={BTN_PRIMARY}>
          <Play />
          Chạy
        </button>
      </div>
    </form>
  );
}
