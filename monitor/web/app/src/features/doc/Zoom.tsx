import * as Dialog from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import { Close } from '../../app/icons';
import { BTN_GHOST } from '../../app/ui';

// The ⤢ button in the corner of a mermaid block or a table: it opens that block large in a nested dialog.
export function ZoomButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Phóng to"
      onClick={onClick}
      className="absolute right-1 top-1 z-10 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-panel/90 text-muted hover:bg-chip"
    >
      ⤢
    </button>
  );
}

// Nested dialog above the card drawer (z-50). Radix closes only the topmost dialog on Escape.
// `controls` sits in the header row, next to the title and the close button.
export function ZoomDialog({
  open,
  onOpenChange,
  title,
  controls,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  controls?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[#2b2620]/30" />
        <Dialog.Content
          className="fixed inset-3 z-50 flex flex-col rounded-[20px] border border-line bg-panel text-text shadow-card"
          aria-describedby={undefined}
        >
          <div className="flex flex-none items-center gap-2 border-b border-line px-5 py-2">
            <Dialog.Title className="mr-auto text-sm font-semibold">{title}</Dialog.Title>
            {controls}
            <Dialog.Close aria-label="Đóng" className={BTN_GHOST}>
              <Close />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
