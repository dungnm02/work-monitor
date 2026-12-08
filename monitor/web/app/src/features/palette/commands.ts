import type { BoardState } from '@work-monitor/shared';
import { postJson } from '../../api/client';
import type { DialogRequest } from '../../app/dialog';
import type { ToastFn } from '../../app/toast';
import { safeHttpUrl } from '../../board/format';
import { getActivityState, setActivityOpen, track } from '../activity/store';

export type CommandGroup = 'Task' | 'Board';

export interface Command {
  id: string;
  label: string;
  // Shown on the right of the row: the card key for task commands.
  hint?: string;
  group: CommandGroup;
  run: () => void;
}

export interface CommandDeps {
  open: (request: DialogRequest) => void;
  toast: ToastFn;
  focusCard: (key: string) => void;
  openUrl: (url: string) => void;
}

type RefreshReply = { ok?: boolean; reason?: string; syncing?: boolean; started?: boolean };

// Same steps and messages as the header's Tải lại sprint button (board/Header.tsx).
async function refreshSprint(toast: ToastFn): Promise<void> {
  let warn = '';
  try {
    const out = await track('Tải lại sprint', async () => {
      const body = await postJson<RefreshReply>('/api/refresh', {});
      if (!body.ok) return { ok: false, detail: body.reason || 'Không tải lại được sprint' };
      if (body.syncing && body.started === false) warn = 'Đang đồng bộ rồi, chờ xong nhé';
      return { ok: true, detail: body.syncing ? '' : 'Đã tải lại sprint' };
    });
    if (!out.ok) toast(out.detail || 'Không tải lại được sprint');
    else if (warn) toast(warn);
    else if (out.detail) toast(out.detail, { ok: true });
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Không tải lại được sprint');
  }
}

// Every command the palette can run, for the board as it is now. Board commands come first.
export function buildCommands(state: BoardState | undefined, deps: CommandDeps): Command[] {
  const { open, toast, focusCard, openUrl } = deps;
  const board: Command[] = [
    { id: 'board:refresh', label: 'Tải lại sprint', group: 'Board', run: () => void refreshSprint(toast) },
    { id: 'board:report', label: 'Báo cáo', group: 'Board', run: () => open({ kind: 'report' }) },
  ];
  if (state?.runner?.enabled) {
    board.push({ id: 'board:agents', label: 'Agents', group: 'Board', run: () => open({ kind: 'agents' }) });
  }
  board.push({ id: 'board:activity', label: 'Tiến trình', group: 'Board', run: () => setActivityOpen(!getActivityState().open) });

  const task: Command[] = [];
  for (const card of state?.cards ?? []) {
    const { key } = card;
    // Opens the card drawer (works for a card in a folded column too) and flashes the card behind it.
    const openCard = () => {
      focusCard(key);
      open({ kind: 'card', key });
    };
    // No hint: the label already starts with the key, so the row would show it twice.
    task.push({ id: `task:${key}:focus`, label: `${key} · ${card.title}`, group: 'Task', run: openCard });
    task.push({ id: `task:${key}:worklog`, label: `Log giờ ${key}`, hint: key, group: 'Task', run: () => open({ kind: 'worklog', key }) });
    if (card.worktree) {
      task.push({ id: `task:${key}:diff`, label: `Xem diff ${key}`, hint: key, group: 'Task', run: () => open({ kind: 'diff', key }) });
    }
    if (card.running || card.lastRun || card.hasLog) {
      task.push({
        id: `task:${key}:progress`,
        label: `Xem tiến độ ${key}`,
        hint: key,
        group: 'Task',
        run: () => open({ kind: 'progress', key }),
      });
    }
    const url = safeHttpUrl(card.url);
    if (url) {
      task.push({ id: `task:${key}:jira`, label: `Mở Jira ${key}`, hint: key, group: 'Task', run: () => openUrl(url) });
    }
  }
  return [...board, ...task];
}

// Lower case, no accents, đ→d, so "dang nhap" finds "Đăng nhập".
export function normalizeText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

// 0: the label starts with the query, 1: a word in the label starts with it, 2: it is somewhere in label or key.
// Returns -1 when the command does not match.
export function matchRank(command: Command, query: string): number {
  const label = normalizeText(command.label);
  const hint = normalizeText(command.hint ?? '');
  if (label.startsWith(query)) return 0;
  let at = label.indexOf(query);
  while (at > 0) {
    if (!isWordChar(label[at - 1])) return 1;
    at = label.indexOf(query, at + 1);
  }
  return label.includes(query) || hint.includes(query) ? 2 : -1;
}

// Commands matching `query`, grouped, best rank first in each group. An empty query keeps buildCommands' order.
const GROUP_ORDER: Record<Command['group'], number> = { Board: 0, Task: 1 };

export function filterCommands(commands: Command[], query: string): Command[] {
  const q = normalizeText(query).trim();
  if (!q) return commands;
  return (
    commands
      .map((command, index) => ({ command, index, rank: matchRank(command, q) }))
      .filter((m) => m.rank >= 0)
      // Group first (Board, then Task) so each heading shows once, then the best match inside the group.
      .sort((a, b) => GROUP_ORDER[a.command.group] - GROUP_ORDER[b.command.group] || a.rank - b.rank || a.index - b.index)
      .map((m) => m.command)
  );
}
