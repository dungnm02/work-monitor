import * as Dialog from '@radix-ui/react-dialog';
import { Component, type ComponentType, createContext, lazy, type ReactNode, Suspense, useContext, useMemo, useState } from 'react';

// Every dialog the board can open. Only one is open at a time: a new request replaces the old one.
// `back`: the request to show again when this one closes (the skill editor returns to ⚙ Agents, as the old board stacked them).
export type DialogRequest =
  | { kind: 'doc'; key: string; file: string }
  | { kind: 'log'; key: string }
  | { kind: 'diff'; key: string }
  | { kind: 'report' }
  | { kind: 'worklog'; key: string; date?: string }
  | { kind: 'transition'; key: string }
  | { kind: 'agents' }
  | { kind: 'skill'; name: string; back?: DialogRequest };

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

// Dialogs that need the full width (side-by-side diff). Others use the default width.
const WIDE: ReadonlySet<DialogKind> = new Set<DialogKind>(['diff']);

// One component per kind. Each feature folder exports its own <Kind>Dialog.
// Each dialog gets the whole request as `request`: spreading it would lose `key` (React reserves that prop name).
export type DialogProps<K extends DialogKind> = { request: DialogOf<K> };
// Each dialog is its own chunk (diff, markdown and the rest are heavy): it loads the first time it is opened.
// The doc dialog is also preloaded when the board is idle (preloadDialogs), so its loader is shared and memoised.
function once<T>(fn: () => T): () => T {
  let value: T | undefined;
  let called = false;
  return () => {
    if (!called) {
      value = fn();
      called = true;
    }
    return value as T;
  };
}
const loadDoc = once(() => import('../features/doc'));

// Warms the doc dialog's chunk. Safe to call many times: the chunk is requested once. Diff and mermaid are not preloaded.
export function preloadDialogs(): Promise<unknown> {
  return loadDoc();
}

const DIALOGS: { [K in DialogKind]: ComponentType<DialogProps<K>> } = {
  doc: lazy(() => loadDoc().then((m) => ({ default: m.DocDialog }))),
  log: lazy(() => import('../features/log').then((m) => ({ default: m.LogDialog }))),
  diff: lazy(() => import('../features/diff').then((m) => ({ default: m.DiffDialog }))),
  report: lazy(() => import('../features/report').then((m) => ({ default: m.ReportDialog }))),
  worklog: lazy(() => import('../features/worklog').then((m) => ({ default: m.WorklogDialog }))),
  transition: lazy(() => import('../features/transition').then((m) => ({ default: m.TransitionDialog }))),
  agents: lazy(() => import('../features/agents').then((m) => ({ default: m.AgentsDialog }))),
  skill: lazy(() => import('../features/skill-editor').then((m) => ({ default: m.SkillDialog }))),
};

interface DialogApi {
  current: DialogRequest | null;
  open: (request: DialogRequest) => void;
  close: () => void;
}
type DialogActions = Pick<DialogApi, 'open' | 'close'>;

// Two contexts: the actions never change, so a card that only opens dialogs does not re-render when one opens or closes.
const DialogStateContext = createContext<DialogRequest | null | undefined>(undefined);
const DialogActionsContext = createContext<DialogActions | null>(null);

export function DialogProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<DialogRequest | null>(null);
  const actions = useMemo<DialogActions>(
    () => ({
      open: (request) => setCurrent(request),
      // Closing shows the request the dialog was opened from, if any.
      close: () => setCurrent((prev) => (prev && 'back' in prev ? (prev.back ?? null) : null)),
    }),
    [],
  );
  return (
    <DialogActionsContext.Provider value={actions}>
      <DialogStateContext.Provider value={current}>{children}</DialogStateContext.Provider>
    </DialogActionsContext.Provider>
  );
}

export function useDialogActions(): DialogActions {
  const actions = useContext(DialogActionsContext);
  if (!actions) throw new Error('useDialogActions must be used inside DialogProvider');
  return actions;
}

export function useDialog(): DialogApi {
  const actions = useDialogActions();
  const current = useContext(DialogStateContext);
  return { current: current ?? null, ...actions };
}

// A dialog chunk that cannot load (the web build changed while the page was open, so its hashed file is gone) must not
// blank the board: the error stays inside the dialog, which offers a reload. The host keys the dialog by request, so the
// boundary is fresh for each request.
class DialogLoadBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="p-5">
        <p className="text-muted">Không mở được cửa sổ này — có thể board vừa được cập nhật.</p>
        <button type="button" onClick={() => window.location.reload()} className="mt-3 rounded border border-line px-3 py-1 text-sm">
          Tải lại trang
        </button>
      </div>
    );
  }
}

// Renders the one dialog in `current`. Its key changes with the request, so a new request unmounts the old
// dialog and its queries abort. Closing unmounts it the same way.
export function DialogHost() {
  const { current, close } = useDialog();
  const key = current ? JSON.stringify(current) : 'closed';
  const Current = current ? (DIALOGS[current.kind] as ComponentType<{ request: DialogRequest }>) : null;
  return (
    <Dialog.Root
      key={key}
      open={current !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-[#2b2620]/30" />
        {current && Current && (
          <Dialog.Content
            className={`fixed left-1/2 top-1/2 max-h-[90vh] ${WIDE.has(current.kind) ? 'w-[96vw]' : 'w-[min(960px,94vw)]'} -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-[20px] border border-line bg-panel text-text shadow-card`}
            aria-describedby={undefined}
          >
            <Dialog.Title className="sr-only">{TITLES[current.kind]}</Dialog.Title>
            <DialogLoadBoundary>
              <Suspense fallback={<p className="p-5 text-muted">Đang tải…</p>}>
                <Current request={current} />
              </Suspense>
            </DialogLoadBoundary>
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}
