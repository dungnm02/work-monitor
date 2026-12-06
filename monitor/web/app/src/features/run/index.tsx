import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import type { BoardState, Card, KeyBody, RunBody } from '@work-monitor/shared';
import { Fragment, type ReactNode, useState } from 'react';
import { useDialogActions } from '../../app/dialog';
import { Diff, Editor, Log, Play, Stop } from '../../app/icons';
import { useToast } from '../../app/toast';
import { BTN_PRIMARY, BTN_SECONDARY, CARD_BTN } from '../../app/ui';
import { blockingReason, missingOf } from '../../board/MissingFields';
import { COLS } from '../../board/columns';
import { useCardMove } from '../../board/dnd/useCardMoves';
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
  codeHost?: string;
}

// The runner's actions and which agents are switched off; undefined when the runner is off.
const runnerMenu = (state: BoardState): RunnerMenu | undefined => {
  const runner = state.runner;
  if (!runner?.enabled) return undefined;
  // CODE_HOST crosses the JSON boundary; read it defensively so a board built by an older server still type-checks.
  const codeHost = (runner as { codeHost?: unknown }).codeHost;
  return {
    actions: (runner.actions ?? []) as Action[],
    offAgents: (runner.agents ?? []).filter((a) => !a.enabled).map((a) => a.name),
    codeHost: typeof codeHost === 'string' ? codeHost : undefined,
  };
};

// The PR link of a review card (docs/13 §5.1); a string from the server, anything else is no PR.
const prOf = (card: Card): string | null => {
  const pr = (card as { pr?: unknown }).pr;
  return typeof pr === 'string' ? pr : null;
};

// The old board's card actions: plain muted buttons, a bordered ⋯ menu, and the accent ▶ action; all 32 px high.
const MENU = `${BTN_SECONDARY} ${CARD_BTN}`;
const GROUP_LABEL = 'px-2.5 pt-2 pb-1 text-[11px] font-semibold uppercase text-muted';
const SEPARATOR = 'my-1 h-px bg-line';
const ITEM = 'cursor-pointer rounded-lg px-2.5 py-1.5 text-sm outline-none data-[highlighted]:bg-chip';
// Menu group names by step; a skill without a name here shows its id.
const SKILL_GROUP: Record<string, string> = {
  'requirement-analyzer': 'Phân tích',
  'solution-designer': 'Thiết kế',
  'plan-writer': 'Kế hoạch',
  'code-implementer': 'Code',
  'test-assistant': 'Test',
  reviewer: 'Review',
};
const groupName = (skill: string): string => SKILL_GROUP[skill] ?? skill;

function Btn({ onClick, title, primary, disabled, children }: { onClick: () => void; title?: string; primary?: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" title={title} disabled={disabled} onClick={onClick} className={`${primary ? BTN_PRIMARY : BTN_SECONDARY} ${CARD_BTN}`}>
      {children}
    </button>
  );
}

// The action buttons of a card (the old board's actionsHtml): ▶ suggested action, ⋯ menu per agent, Huỷ while running,
// 📜 Log, 🔀 Diff and 📝 Editor for a card with a worktree (Editor only when `editor` is set: the board card leaves it to the drawer).
// Nothing when the runner is off or the card is Done.
export function CardActions({ card, editor = true }: { card: Card; editor?: boolean }) {
  const menu = useBoardSelect(runnerMenu, jsonEqual);
  const { open } = useDialogActions();
  const toast = useToast();
  // Only on the board: the drawer is outside it and has no move (the card can still be dragged there).
  const move = useCardMove();
  // The move re-mounts the card in its new column, so Radix's focus restore lands on the dead trigger: focus the
  // trigger of the moved card again, by key, after that render. Runs from the old card, which is already unmounted.
  const moveAndFocus = (key: string, column: string) =>
    void move?.(key, column).then(() =>
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(`article[data-key="${key}"] [data-act="run-menu"]`)?.focus();
      }),
    );
  const [request, setRequest] = useState<RunRequest | null>(null);
  // A refused request stays on the activity row (⚠) and is toasted with the same reason (old board's toast).
  const tracked = (...args: Parameters<typeof postTracked>) =>
    void postTracked(...args).then((out) => {
      if (!out.ok) toast(out.detail || args[3]);
      else if (out.warnings?.length) toast(out.warnings.join(' · '));
    });
  if (!menu || card.column === 'done') return null;

  const { key } = card;
  // A review card with a block description field may not start: the reason stays visible, not only in a tooltip.
  const blocked = card.type === 'review' ? blockingReason(missingOf(card)) : null;
  const isBlocked = (id: string) => !!blocked && id === 'review';
  // The server sends card.actions for every card; a card without it shows every action.
  const allowed = (id: string) => !card.actions || card.actions.includes(id);
  // CODE_HOST=gh and a PR link: the server reads the PR, so no branch is typed. Otherwise a code review asks for one.
  const usesPr = (action: string) => action === 'review' && card.type === 'review' && card.reviewKind === 'code' && menu.codeHost === 'gh' && !!prOf(card);
  const needsBranch = (action: string) => action === 'review' && card.type === 'review' && card.reviewKind === 'code' && !usesPr(action);
  const label = (id: string) => menu.actions.find((a) => a.id === id)?.label ?? id;
  const skillOf = (id: string) => menu.actions.find((a) => a.id === id)?.skill ?? '';
  const run = (note: string, branch?: string) => {
    if (!request) return;
    tracked(
      `Chạy ${request.action} · ${key}`,
      '/api/run',
      { key, action: request.action, note, session: request.session, branch } satisfies RunBody,
      'Không chạy được agent',
      { kind: 'run', key },
    );
    setRequest(null);
  };

  const log = card.hasLog ? (
    <Btn onClick={() => open({ kind: 'log', key })}>
      <Log />
      Log
    </Btn>
  ) : null;
  const worktree = card.worktree ? (
    <>
      <Btn title="Thay đổi trong worktree so với nhánh gốc" onClick={() => open({ kind: 'diff', key })}>
        <Diff />
        Diff
      </Btn>
      {editor && (
        <Btn
          title="Mở worktree bằng editor đã cấu hình (EDITOR_KIND / EDITOR_COMMAND)"
          onClick={() => tracked(`Mở editor · ${key}`, '/api/open-editor', { key } satisfies KeyBody, 'Không mở được editor')}
        >
          <Editor />
          Editor
        </Btn>
      )}
    </>
  ) : null;
  const note = (
    <RunNoteDialog
      request={request}
      branchRequired={request !== null && needsBranch(request.action)}
      pr={request !== null && usesPr(request.action) ? prOf(card) : null}
      onClose={() => setRequest(null)}
      onSubmit={run}
    />
  );

  if (card.running) {
    return (
      <>
        <Btn onClick={() => tracked(`Huỷ agent · ${key}`, '/api/cancel', { key } satisfies KeyBody, 'Không huỷ được')}>
          <Stop />
          Huỷ
        </Btn>
        {log}
        {worktree}
        {note}
      </>
    );
  }

  const resumable = (card.resumable ?? []).filter(allowed);
  const suggest = card.suggest && allowed(card.suggest) ? card.suggest : null;
  const cont = suggest !== null && resumable.includes(suggest);
  const primary = suggest ? (
    <Btn primary disabled={isBlocked(suggest)} title={`${skillOf(suggest)}${cont ? ' · Tiếp tục phiên trước' : ''}`} onClick={() => setRequest({ key, action: suggest })}>
      <Play />
      {`${cont ? '↻ ' : ''}${label(suggest)}`}
    </Btn>
  ) : null;

  // One group per agent, in the order the actions come; actions of switched-off agents are left out.
  const groups = new Map<string, Action[]>();
  for (const a of menu.actions) {
    if (menu.offAgents.includes(a.skill) || !allowed(a.id)) continue;
    groups.set(a.skill, [...(groups.get(a.skill) ?? []), a]);
  }
  const item = (id: string, text: string, session?: 'new') => {
    const isSuggested = !session && id === suggest;
    return (
      <DropdownMenu.Item
        key={`${id}|${session ?? 'continue'}`}
        disabled={isBlocked(id)}
        onSelect={() => setRequest({ key, action: id, session })}
        className={isSuggested ? `${ITEM} font-bold` : ITEM}
      >
        {text}
        {isSuggested && <span className="ml-2 font-normal text-accent">• Gợi ý</span>}
      </DropdownMenu.Item>
    );
  };

  return (
    <>
      {primary}
      {blocked && <span className="text-xs font-semibold text-danger">{`⛔ ${blocked}`}</span>}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger data-act="run-menu" className={MENU}>⋯ Chạy agent</DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={6}
            collisionPadding={8}
            // Capped to the room Radix finds, so a long menu scrolls instead of running off the screen.
            style={{ maxHeight: 'var(--radix-dropdown-menu-content-available-height)' }}
            className="z-50 min-w-[200px] overflow-y-auto rounded-xl border border-line bg-panel p-1 shadow-card"
          >
            {[...groups].map(([skill, actions], index) => (
              <Fragment key={skill}>
                {index > 0 && <DropdownMenu.Separator className={SEPARATOR} />}
                <DropdownMenu.Group aria-label={groupName(skill)}>
                  <DropdownMenu.Label className={GROUP_LABEL} title={skill}>
                    {groupName(skill)}
                  </DropdownMenu.Label>
                  {actions.map((a) => item(a.id, `${resumable.includes(a.id) ? '↻ ' : ''}${a.label}`))}
                </DropdownMenu.Group>
              </Fragment>
            ))}
            {resumable.length > 0 && (
              <>
                {groups.size > 0 && <DropdownMenu.Separator className={SEPARATOR} />}
                <DropdownMenu.Group aria-label="Phiên mới">
                  <DropdownMenu.Label className={GROUP_LABEL}>Phiên mới</DropdownMenu.Label>
                  {resumable.map((id) => item(id, `${label(id)} · phiên mới`, 'new'))}
                </DropdownMenu.Group>
              </>
            )}
            {move && (
              <>
                {(groups.size > 0 || resumable.length > 0) && <DropdownMenu.Separator className={SEPARATOR} />}
                <DropdownMenu.Group aria-label="Chuyển sang">
                  <DropdownMenu.Label className={GROUP_LABEL}>Chuyển sang</DropdownMenu.Label>
                  {Object.entries(COLS)
                    .filter(([col]) => col !== card.column)
                    .map(([col, meta]) => (
                      <DropdownMenu.Item key={col} onSelect={() => moveAndFocus(key, col)} className={ITEM}>
                        {meta.name}
                      </DropdownMenu.Item>
                    ))}
                </DropdownMenu.Group>
              </>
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
