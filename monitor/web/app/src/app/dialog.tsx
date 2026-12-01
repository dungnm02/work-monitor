import * as Dialog from '@radix-ui/react-dialog';
import { type ComponentType, createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { ActivityPanel } from '../features/activity';
import { AgentsDialog } from '../features/agents';
import { DiffDialog } from '../features/diff';
import { DocDialog } from '../features/doc';
import { LogDialog } from '../features/log';
import { ReportDialog } from '../features/report';
import { SkillDialog } from '../features/skill-editor';
import { TransitionDialog } from '../features/transition';
import { WorklogDialog } from '../features/worklog';

// Every dialog the board can open. Only one is open at a time: a new request replaces the old one.
export type DialogRequest =
  | { kind: 'doc'; key: string; file: string }
  | { kind: 'log'; key: string }
  | { kind: 'diff'; key: string }
  | { kind: 'report' }
  | { kind: 'worklog'; key: string; date?: string }
  | { kind: 'transition'; key: string }
  | { kind: 'agents' }
  | { kind: 'skill'; name: string };

export type DialogKind = DialogRequest['kind'];
export type DialogOf<K extends DialogKind> = Extract<DialogRequest, { kind: K }>;

const TITLES: Record<DialogKind, string> = {
  doc: 'Tài liệu',
  log: 'Log',
  diff: 'Diff',
  report: 'Báo cáo',
  worklog: '⏱ Log giờ',
  transition: 'Cập nhật trạng thái sub-task',
  agents: '⚙ Agents',
  skill: '✎ Sửa skill',
};

// One component per kind. Each feature folder exports its own <Kind>Dialog.
const DIALOGS: { [K in DialogKind]: ComponentType<DialogOf<K>> } = {
  doc: DocDialog,
  log: LogDialog,
  diff: DiffDialog,
  report: ReportDialog,
  worklog: WorklogDialog,
  transition: TransitionDialog,
  agents: AgentsDialog,
  skill: SkillDialog,
};

interface DialogApi {
  current: DialogRequest | null;
  open: (request: DialogRequest) => void;
  close: () => void;
}

const DialogContext = createContext<DialogApi | null>(null);

export function DialogProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<DialogRequest | null>(null);
  const open = useCallback((request: DialogRequest) => setCurrent(request), []);
  const close = useCallback(() => setCurrent(null), []);
  const api = useMemo(() => ({ current, open, close }), [current, open, close]);
  return <DialogContext.Provider value={api}>{children}</DialogContext.Provider>;
}

export function useDialog(): DialogApi {
  const api = useContext(DialogContext);
  if (!api) throw new Error('useDialog must be used inside DialogProvider');
  return api;
}

// Renders the one dialog in `current`. Its key changes with the request, so a new request unmounts the old
// dialog and its queries abort. Closing unmounts it the same way.
export function DialogHost() {
  const { current, close } = useDialog();
  const key = current ? JSON.stringify(current) : 'closed';
  const Current = current ? (DIALOGS[current.kind] as ComponentType<DialogRequest>) : null;
  return (
    <Dialog.Root
      key={key}
      open={current !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40" />
        {current && Current && (
          <Dialog.Content
            className="fixed left-1/2 top-1/2 max-h-[90vh] w-[min(960px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-lg bg-panel text-text shadow-xl"
            aria-describedby={undefined}
          >
            <Dialog.Title className="sr-only">{TITLES[current.kind]}</Dialog.Title>
            <Current {...current} />
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// Non-dialog slots. G1 only needs them to exist; the real panels come in G2/G3.
export { ActivityPanel };
