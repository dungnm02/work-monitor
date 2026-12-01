import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import type { BoardState, Card } from '@work-monitor/shared';
import { type ReactNode, useState } from 'react';
import { useDialogActions } from '../../app/dialog';
import { useToast } from '../../app/toast';
import { postTracked } from '../activity/store';
import { jsonEqual, useBoardSelect } from './boardSelect';
import { RunNoteDialog, type RunRequest } from './RunNoteDialog';

interface Action {
  id: string;
  label: string;
  skill: string;
}
interface RunnerMenu {
  actions: Action[];
  offAgents: string[];
}

// The runner's actions and which agents are switched off; undefined when the runner is off.
const runnerMenu = (state: BoardState): RunnerMenu | undefined =>
  state.runner?.enabled
    ? {
        actions: (state.runner.actions ?? []) as Action[],
        offAgents: (state.runner.agents ?? []).filter((a) => !a.enabled).map((a) => a.name),
      }
    : undefined;

// The old board's card actions: plain muted buttons, a bordered ⋯ menu, and the accent ▶ action; all 32 px high.
const GHOST = 'inline-flex min-h-8 items-center rounded-md px-2 text-xs text-muted hover:bg-chip';
const MENU = 'inline-flex min-h-8 items-center rounded-md border border-line bg-panel px-2 text-xs hover:bg-chip';
const PRIMARY =
  'inline-flex min-h-8 items-center rounded-md border border-accent bg-accent px-3 text-xs font-medium text-on-accent hover:opacity-90';

function Btn({ onClick, title, primary, children }: { onClick: () => void; title?: string; primary?: boolean; children: ReactNode }) {
  return (
    <button type="button" title={title} onClick={onClick} className={primary ? PRIMARY : GHOST}>
      {children}
    </button>
  );
}

// The action buttons of a card (the old board's actionsHtml): ▶ suggested action, ⋯ menu per agent, Huỷ while running,
// 📜 Log, 🔀 Diff and 📝 Editor for a card with a worktree. Nothing when the runner is off or the card is Done.
export function CardActions({ card }: { card: Card }) {
  const menu = useBoardSelect(runnerMenu, jsonEqual);
  const { open } = useDialogActions();
  const toast = useToast();
  const [request, setRequest] = useState<RunRequest | null>(null);
  // A refused request stays on the activity row (⚠) and is toasted with the same reason (old board's toast).
  const tracked = (...args: Parameters<typeof postTracked>) =>
    void postTracked(...args).then((out) => {
      if (!out.ok) toast(out.detail || args[3]);
    });
  if (!menu || card.column === 'done') return null;

  const { key } = card;
  const label = (id: string) => menu.actions.find((a) => a.id === id)?.label ?? id;
  const skillOf = (id: string) => menu.actions.find((a) => a.id === id)?.skill ?? '';
  const run = (note: string) => {
    if (!request) return;
    tracked(
      `Chạy ${request.action} · ${key}`,
      '/api/run',
      { key, action: request.action, note, session: request.session },
      'Không chạy được agent',
      { kind: 'run', key },
    );
    setRequest(null);
  };

  const log = card.hasLog ? <Btn onClick={() => open({ kind: 'log', key })}>📜 Log</Btn> : null;
  const worktree = card.worktree ? (
    <>
      <Btn title="Thay đổi trong worktree so với nhánh gốc" onClick={() => open({ kind: 'diff', key })}>
        🔀 Diff
      </Btn>
      <Btn
        title="Mở worktree bằng RUNNER_EDITOR"
        onClick={() => tracked(`Mở editor · ${key}`, '/api/open-editor', { key }, 'Không mở được editor')}
      >
        📝 Editor
      </Btn>
    </>
  ) : null;
  const note = <RunNoteDialog request={request} onClose={() => setRequest(null)} onSubmit={run} />;

  if (card.running) {
    return (
      <>
        <Btn onClick={() => tracked(`Huỷ agent · ${key}`, '/api/cancel', { key }, 'Không huỷ được')}>⏹ Huỷ</Btn>
        {log}
        {worktree}
        {note}
      </>
    );
  }

  const resumable = card.resumable ?? [];
  const suggest = card.suggest ?? null;
  const cont = suggest !== null && resumable.includes(suggest);
  const primary = suggest ? (
    <Btn primary title={`${skillOf(suggest)}${cont ? ' · Tiếp tục phiên trước' : ''}`} onClick={() => setRequest({ key, action: suggest })}>
      {`▶ ${cont ? '↻ ' : ''}${label(suggest)}`}
    </Btn>
  ) : null;

  // One group per agent, in the order the actions come; actions of switched-off agents are left out.
  const groups = new Map<string, Action[]>();
  for (const a of menu.actions) {
    if (menu.offAgents.includes(a.skill)) continue;
    groups.set(a.skill, [...(groups.get(a.skill) ?? []), a]);
  }
  const item = (id: string, text: string, session?: 'new') => (
    <DropdownMenu.Item
      key={`${id}|${session ?? 'continue'}`}
      onSelect={() => setRequest({ key, action: id, session })}
      className="cursor-pointer rounded px-2 py-1 text-xs outline-none data-[highlighted]:bg-chip"
    >
      {text}
    </DropdownMenu.Item>
  );

  return (
    <>
      {primary}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger className={MENU}>⋯ Chạy agent</DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            // Capped to the room Radix finds, so a long menu scrolls instead of running off the screen.
            style={{ maxHeight: 'var(--radix-dropdown-menu-content-available-height)' }}
            className="z-30 min-w-[200px] overflow-y-auto rounded-md border border-line bg-panel p-1 shadow-lg"
          >
            {[...groups].map(([skill, actions]) => (
              <DropdownMenu.Group key={skill} aria-label={skill}>
                <DropdownMenu.Label className="px-2 py-1 text-[11px] font-semibold text-muted">{skill}</DropdownMenu.Label>
                {actions.map((a) => item(a.id, `${resumable.includes(a.id) ? '↻ ' : ''}${a.label}`))}
              </DropdownMenu.Group>
            ))}
            {resumable.length > 0 && (
              <DropdownMenu.Group aria-label="Phiên mới">
                <DropdownMenu.Label className="px-2 py-1 text-[11px] font-semibold text-muted">Phiên mới</DropdownMenu.Label>
                {resumable.map((id) => item(id, `${label(id)} · phiên mới`, 'new'))}
              </DropdownMenu.Group>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {log}
      {worktree}
      {note}
    </>
  );
}
