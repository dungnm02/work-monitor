import type { BoardState, Card } from '@work-monitor/shared';
import { useMemo, useState } from 'react';
import type { DialogRequest } from '../../app/dialog';
import { useDialogActions } from '../../app/dialog';
import { Check } from '../../app/icons';
import { BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY, PILL, TINT_DANGER } from '../../app/ui';

const OPEN_KEY = 'wm.needsYouOpen';
const DANGER_TAG = TINT_DANGER;
const YOU_TAG = 'bg-you text-you-line';
const AI_TAG = 'bg-ai text-ai-line';
const WIDE_SCREEN = '(min-width: 80rem)';

interface NeedTag {
  tag: string;
  tagClass: string;
}
type NeedAction = { label: string; request: DialogRequest };

// One row per card: every reason it needs the human, and the row's action.
export interface NeedItem {
  key: string;
  title: string;
  tags: NeedTag[];
  action: NeedAction;
}

type Need = NeedTag & { action?: NeedAction };
type Rule = (card: Card) => Need | null;

const progressAction = (card: Card) =>
  card.running || card.lastRun || card.hasLog ? { label: 'Xem tiến độ', request: { kind: 'progress' as const, key: card.key } } : undefined;
// A row whose reasons offer no action opens the card drawer instead.
const openCard = (card: Card): NeedAction => ({ label: 'Mở thẻ', request: { kind: 'card', key: card.key } });

// Priority order: the first rule's reasons come first, then the next rule's, each in board order.
const RULES: Rule[] = [
  (c) => (c.urgent ? { tag: 'Agent hỏi quyền', tagClass: DANGER_TAG, action: progressAction(c) } : null),
  (c) => (c.silent || c.stall ? { tag: 'Có thể treo', tagClass: DANGER_TAG, action: progressAction(c) } : null),
  (c) =>
    c.column === 'you'
      ? {
          tag: 'Đến lượt bạn',
          tagClass: YOU_TAG,
          action: c.worktree ? { label: 'Xem diff', request: { kind: 'diff', key: c.key } } : progressAction(c),
        }
      : null,
  (c) =>
    (c.proposals ?? []).length > 0
      ? { tag: 'Đề xuất Jira', tagClass: AI_TAG, action: { label: 'Xem & xác nhận', request: { kind: 'transition', key: c.key } } }
      : null,
  (c) =>
    c.time?.flags.some((f) => f.id === 'done-no-log')
      ? { tag: 'Done chưa log giờ', tagClass: YOU_TAG, action: { label: 'Log giờ', request: { kind: 'worklog', key: c.key } } }
      : null,
];

// Rows come in the order of their first reason; each row keeps the first action its reasons offer.
export function needsYouItems(cards: Card[]): NeedItem[] {
  const rows = new Map<string, { card: Card; tags: NeedTag[]; action?: NeedAction }>();
  for (const rule of RULES) {
    for (const card of cards) {
      const need = rule(card);
      if (!need) continue;
      const row = rows.get(card.key) ?? { card, tags: [] };
      row.tags.push({ tag: need.tag, tagClass: need.tagClass });
      row.action ??= need.action;
      rows.set(card.key, row);
    }
  }
  return [...rows.values()].map(({ card, tags, action }) => ({ key: card.key, title: card.title, tags, action: action ?? openCard(card) }));
}

// Scrolls the card into view and flashes it, so the tray item points at the card it is about.
function focusCard(key: string) {
  const el = document.querySelector<HTMLElement>(`article[data-key="${CSS.escape(key)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.add('ring-2', 'ring-accent');
  setTimeout(() => el.classList.remove('ring-2', 'ring-accent'), 1200);
}

// Remembers whether the tray is expanded. Until the user chooses, it opens only where the board leaves room for it (Tailwind lg).
// Storage may be blocked, then it stays open on each load.
function readOpen(): boolean {
  try {
    const stored = localStorage.getItem(OPEN_KEY);
    return stored === null ? window.matchMedia(WIDE_SCREEN).matches : stored !== '0';
  } catch {
    return true;
  }
}

function saveOpen(open: boolean): void {
  try {
    localStorage.setItem(OPEN_KEY, open ? '1' : '0');
  } catch {
    // Not remembered: the tray opens again on the next load.
  }
}

function NeedRow({ item, primary, onOpen }: { item: NeedItem; primary: boolean; onOpen: (request: DialogRequest) => void }) {
  const { action } = item;
  return (
    <div className="flex flex-col gap-2 rounded-[14px] bg-panel p-3.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {item.tags.map((t) => (
          <span key={t.tag} className={`${PILL} ${t.tagClass}`}>
            {t.tag}
          </span>
        ))}
        <span className="text-xs font-semibold text-muted">{item.key}</span>
      </div>
      <button type="button" onClick={() => focusCard(item.key)} className="line-clamp-2 text-left font-semibold leading-snug">
        {item.title}
      </button>
      {/* The key in the name tells the three "Xem & xác nhận" buttons of a tray apart. */}
      <button
        type="button"
        onClick={() => onOpen(action.request)}
        aria-label={`${action.label} · ${item.key}`}
        className={primary ? BTN_PRIMARY : BTN_SECONDARY}
      >
        {action.label}
      </button>
    </div>
  );
}

export function NeedsYou({ state }: { state: BoardState }) {
  const { open } = useDialogActions();
  const items = useMemo(() => needsYouItems(state.cards), [state.cards]);
  const [expanded, setExpandedState] = useState(readOpen);
  const setExpanded = (value: boolean) => {
    setExpandedState(value);
    saveOpen(value);
  };

  if (items.length === 0) {
    return (
      <aside
        aria-label="Cần bạn"
        title="Không có gì cần bạn"
        className="mt-4 flex w-14 flex-none flex-col items-center gap-3 self-start rounded-[20px] bg-you/60 py-3.5"
      >
        <Check className="h-4 w-4 text-you-line" />
        <h2 className="text-[13px] font-bold text-you-line [writing-mode:vertical-rl]">Không có gì cần bạn</h2>
      </aside>
    );
  }

  const count = <span className="text-xs font-semibold text-muted">{items.length}</span>;

  if (!expanded) {
    return (
      <aside
        aria-label="Cần bạn"
        className="sticky top-[calc(var(--spacing)*3_+_var(--header-h,88px)_+_var(--spacing)*4)] mt-4 flex w-14 flex-none flex-col items-center gap-3 self-start rounded-[20px] bg-you/60 py-3.5"
      >
        <button type="button" aria-label="Mở Cần bạn" className={`${BTN_GHOST} px-2`} onClick={() => setExpanded(true)}>
          Mở
        </button>
        <h2 className="text-[13px] font-bold text-you-line [writing-mode:vertical-rl]">Cần bạn</h2>
        {count}
      </aside>
    );
  }

  return (
    <aside
      aria-label="Cần bạn"
      className="sticky top-[calc(var(--spacing)*3_+_var(--header-h,88px)_+_var(--spacing)*4)] mt-4 flex w-[264px] flex-none flex-col gap-3 self-start rounded-[20px] bg-you/60 px-3.5 pb-3.5"
    >
      <div className="flex items-center gap-2">
        <h2 className="font-bold text-you-line">Cần bạn</h2>
        {count}
        <button
          type="button"
          aria-label="Thu gọn Cần bạn"
          className={`${BTN_GHOST} ml-auto !min-h-7 !px-2 !text-xs`}
          onClick={() => setExpanded(false)}
        >
          Thu gọn
        </button>
      </div>
      {/* Every row has an action (the card drawer when it has none), so the top row, the most urgent, is the primary one. */}
      {items.map((item, i) => (
        <NeedRow key={item.key} item={item} primary={i === 0} onOpen={open} />
      ))}
    </aside>
  );
}
