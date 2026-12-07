import * as Dialog from '@radix-ui/react-dialog';
import { QueryClientContext } from '@tanstack/react-query';
import type { Card } from '@work-monitor/shared';
import {
  Component,
  type ComponentType,
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useBoardCard } from '../features/card/useBoardCard';
import { docQuery } from '../features/doc/query';
import { CloseButton } from './CloseButton';
import { BTN_GHOST, BTN_SECONDARY, OVERLAY } from './ui';

// Every dialog the board can open. Only one is open at a time: a new request replaces the old one.
// Requests with a `key` are card-scoped: they open in the card drawer, with its tabs. The others stay centered.
// `back`: the request to show again when this one closes (the skill editor returns to ⚙ Agents, as the old board stacked them).
export type DialogRequest =
  | { kind: 'card'; key: string }
  | { kind: 'doc'; key: string; file: string }
  | { kind: 'log'; key: string }
  | { kind: 'progress'; key: string }
  | { kind: 'diff'; key: string }
  | { kind: 'tour'; key: string }
  | { kind: 'comments'; key: string }
  | { kind: 'report' }
  | { kind: 'worklog'; key: string; date?: string }
  | { kind: 'transition'; key: string }
  | { kind: 'agents' }
  | { kind: 'skill'; name: string; back?: DialogRequest };

export type DialogKind = DialogRequest['kind'];
export type DialogOf<K extends DialogKind> = Extract<DialogRequest, { kind: K }>;
type CardScopedRequest = Extract<DialogRequest, { key: string }>;

const TITLES: Record<DialogKind, string> = {
  card: 'Tổng quan',
  doc: 'Tài liệu',
  log: 'Log',
  progress: 'Tiến độ',
  diff: 'Diff',
  tour: 'Tour',
  comments: 'Comment đề xuất',
  report: 'Báo cáo',
  worklog: 'Log giờ',
  transition: 'Cập nhật trạng thái sub-task',
  agents: 'Agents',
  skill: 'Sửa skill',
};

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
  card: lazy(() => import('../features/card').then((m) => ({ default: m.CardDialog }))),
  doc: lazy(() => loadDoc().then((m) => ({ default: m.DocDialog }))),
  log: lazy(() => import('../features/log').then((m) => ({ default: m.LogDialog }))),
  progress: lazy(() => import('../features/progress').then((m) => ({ default: m.ProgressDialog }))),
  diff: lazy(() => import('../features/diff').then((m) => ({ default: m.DiffDialog }))),
  tour: lazy(() => import('../features/tour').then((m) => ({ default: m.TourDialog }))),
  comments: lazy(() => import('../features/review-comments').then((m) => ({ default: m.ReviewCommentsDialog }))),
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

// The drawer's wide toggle, read by the dialog inside it (the doc shows its table of contents only when wide).
const DrawerWideContext = createContext(false);

export function useDrawerWide(): boolean {
  return useContext(DrawerWideContext);
}

// Where focus goes when the dialog stack closes: back to the element that opened the first dialog. `tabSwitch`: the
// last open came from inside a dialog (a drawer tab), so the selected tab keeps focus.
interface FocusMemory {
  trigger: HTMLElement | null;
  tabSwitch: boolean;
}
const FocusMemoryContext = createContext<{ current: FocusMemory }>({ current: { trigger: null, tabSwitch: false } });

// The element a dialog opens from. A menu item is about to unmount, so its ⋯ button (which owns the menu) is used instead.
function triggerOf(active: Element | null): HTMLElement | null {
  if (!(active instanceof HTMLElement)) return null;
  const menuId = active.closest('[role="menu"]')?.id;
  if (!menuId) return active;
  return document.querySelector<HTMLElement>(`[aria-controls="${menuId}"]`) ?? active;
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<DialogRequest | null>(null);
  const focus = useRef<FocusMemory>({ trigger: null, tabSwitch: false });
  // Optional: the test helper WithDialogs renders the provider without a query client; the app always has one.
  const queryClient = useContext(QueryClientContext);
  const actions = useMemo<DialogActions>(
    () => ({
      open: (request) => {
        const active = document.activeElement;
        const insideDialog = active instanceof HTMLElement && active.closest('[role="dialog"]') !== null;
        focus.current = { trigger: insideDialog ? focus.current.trigger : triggerOf(active), tabSwitch: insideDialog };
        // The doc text starts downloading with the click, so the dialog does not wait for it after it mounts.
        if (request.kind === 'doc') void queryClient?.prefetchQuery(docQuery(request.key, request.file));
        setCurrent(request);
      },
      // Closing shows the request the dialog was opened from, if any.
      close: () => setCurrent((prev) => (prev && 'back' in prev ? (prev.back ?? null) : null)),
    }),
    [queryClient],
  );
  return (
    <DialogActionsContext.Provider value={actions}>
      <DialogStateContext.Provider value={current}>
        <FocusMemoryContext.Provider value={focus}>{children}</FocusMemoryContext.Provider>
      </DialogStateContext.Provider>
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
        <button type="button" onClick={() => window.location.reload()} className={`mt-3 ${BTN_SECONDARY}`}>
          Tải lại trang
        </button>
      </div>
    );
  }
}

// The drawer's tabs. Tổng quan and Giờ always show; the others only when the card has what they show.
interface DrawerTab {
  kind: DialogKind;
  label: string;
  request: DialogRequest;
}
function drawerTabs(key: string, card: Card | undefined): DrawerTab[] {
  const file = card?.docs.map((d) => (typeof d.file === 'string' ? d.file : null)).find((f) => f !== null);
  const tabs: DrawerTab[] = [{ kind: 'card', label: 'Tổng quan', request: { kind: 'card', key } }];
  if (file) tabs.push({ kind: 'doc', label: 'Tài liệu', request: { kind: 'doc', key, file } });
  if (card?.running || card?.lastRun || card?.hasLog) tabs.push({ kind: 'progress', label: 'Tiến độ', request: { kind: 'progress', key } });
  if (card?.worktree || card?.hasPatch) tabs.push({ kind: 'diff', label: 'Diff', request: { kind: 'diff', key } });
  if (card?.hasTour) tabs.push({ kind: 'tour', label: 'Tour', request: { kind: 'tour', key } });
  if (card?.hasComments) tabs.push({ kind: 'comments', label: 'Comment', request: { kind: 'comments', key } });
  tabs.push({ kind: 'worklog', label: 'Giờ', request: { kind: 'worklog', key } });
  return tabs;
}

const TAB = 'min-h-9 flex-none whitespace-nowrap rounded-xl px-3 text-sm font-semibold';
const TAB_SELECTED = 'bg-chip text-text';
const TAB_IDLE = 'text-muted hover:bg-chip';

// The drawer's top: the card's key and title (the dialog's name), the wide toggle, the close button, and one button per
// view of the card. The selected view is marked with aria-current: a plain button row needs no tablist.
function DrawerHeader({ request, wide, onToggleWide }: { request: CardScopedRequest; wide: boolean; onToggleWide: () => void }) {
  const { key } = request;
  const card = useBoardCard(key);
  const { open, close } = useDialogActions();
  const tabs = drawerTabs(key, card);
  // Transition has no tab of its own: no tab is selected, so the tab strip is left out.
  const hasTab = tabs.some((tab) => tab.kind === request.kind);
  return (
    <div className="flex-none border-b border-line px-5 pb-2 pt-4">
      <div className="flex items-start justify-between gap-3">
        <Dialog.Title className="min-w-0 truncate text-base font-bold">{card ? `${key} · ${card.title}` : key}</Dialog.Title>
        <div className="flex flex-none items-start gap-1">
          <button type="button" aria-pressed={wide} aria-label={wide ? 'Thu nhỏ' : 'Mở rộng'} onClick={onToggleWide} className={BTN_GHOST}>
            {wide ? '⤡' : '⤢'}
          </button>
          <CloseButton onClick={close} />
        </div>
      </div>
      {hasTab && (
        <div className="mt-3 flex gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const selected = tab.kind === request.kind;
            return (
              <button
                key={tab.kind}
                type="button"
                aria-current={selected ? 'page' : undefined}
                onClick={() => open(tab.request)}
                className={`${TAB} ${selected ? TAB_SELECTED : TAB_IDLE}`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Layers: header z-10, activity panel z-20, dialogs z-40 (above the sticky header), nested dialogs / menus /
// popovers z-50 (they open from inside a dialog), toast z-60.
// Card dialogs open as a right-side drawer; the global ones (report, agents, skill) stay centered.
const WIDE_KEY = 'wm.drawer.wide';

function readWide(): boolean {
  try {
    return localStorage.getItem(WIDE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeWide(wide: boolean): void {
  try {
    localStorage.setItem(WIDE_KEY, wide ? '1' : '0');
  } catch {
    // Storage can be blocked: the choice then lasts for this dialog only.
  }
}

function contentClass(request: DialogRequest, wide: boolean): string {
  if ('key' in request) {
    if (wide) return 'fixed inset-3 z-40 flex flex-col rounded-[20px] border border-line bg-panel text-text shadow-card';
    const width = request.kind === 'diff' ? 'w-[min(1200px,96vw)]' : 'w-[min(720px,96vw)]';
    return `fixed inset-y-3 right-3 z-40 flex flex-col ${width} rounded-[20px] border border-line bg-panel text-text shadow-card`;
  }
  return 'fixed left-1/2 top-1/2 z-40 flex max-h-[90vh] w-[min(960px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[20px] border border-line bg-panel text-text shadow-card';
}

// Renders the one dialog in `current`. Its key changes with the request, so a new request unmounts the old
// dialog and its queries abort. Closing unmounts it the same way.
export function DialogHost() {
  const { current, close } = useDialog();
  const focus = useContext(FocusMemoryContext);
  const [wide, setWide] = useState(readWide);
  const key = current ? JSON.stringify(current) : 'closed';
  const Current = current ? (DIALOGS[current.kind] as ComponentType<{ request: DialogRequest }>) : null;

  // Radix leaves focus on <body> when the stack closes; the frame wait lets Radix finish its own focus move first.
  useEffect(() => {
    if (current) return;
    const { trigger } = focus.current;
    focus.current = { trigger: null, tabSwitch: false };
    if (!trigger) return;
    const frame = requestAnimationFrame(() => {
      if (trigger.isConnected) trigger.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [current, focus]);

  const toggleWide = () => {
    const next = !wide;
    setWide(next);
    writeWide(next);
  };

  return (
    <Dialog.Root
      key={key}
      open={current !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={`${OVERLAY} z-40`} />
        {current && Current && (
          <Dialog.Content
            className={contentClass(current, wide)}
            aria-describedby={undefined}
            // A Streamdown fullscreen overlay owns Escape while it is open; the dialog closes with it otherwise.
            onEscapeKeyDown={(event) => {
              if (document.querySelector('[data-streamdown$="fullscreen"]')) event.preventDefault();
            }}
            onOpenAutoFocus={(event) => {
              // A tab switch remounts the dialog: the selected tab takes focus instead of the first control.
              const tab = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[aria-current="page"]');
              if (!focus.current.tabSwitch || !tab) return;
              event.preventDefault();
              tab.focus();
            }}
          >
            {/* Card drawers name themselves with the card (DrawerHeader); the other dialogs are named by their kind. */}
            {!('key' in current) && <Dialog.Title className="sr-only">{TITLES[current.kind]}</Dialog.Title>}
            <DrawerWideContext.Provider value={wide}>
              {'key' in current && <DrawerHeader request={current} wide={wide} onToggleWide={toggleWide} />}
              {/* One scroller per dialog. The margins keep its scrollbar off the rounded corners. */}
              <div className="mr-1 my-2 min-h-0 flex-1 overflow-auto">
                <DialogLoadBoundary>
                  <Suspense fallback={<p className="p-5 text-muted">Đang tải…</p>}>
                    <Current request={current} />
                  </Suspense>
                </DialogLoadBoundary>
              </div>
            </DrawerWideContext.Provider>
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}
