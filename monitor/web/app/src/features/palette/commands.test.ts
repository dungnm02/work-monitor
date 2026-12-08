import type { BoardState, Card } from '@work-monitor/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { postJson } from '../../api/client';
import { loadFixture } from '../../board/test-utils';
import { clearFinished } from '../activity/store';
import { buildCommands, type Command, type CommandDeps, filterCommands, normalizeText } from './commands';

vi.mock('../../api/client', () => ({ postJson: vi.fn() }));

function deps() {
  const d: CommandDeps = { open: vi.fn(), toast: vi.fn(), focusCard: vi.fn(), openUrl: vi.fn() };
  return d as CommandDeps & Record<keyof CommandDeps, ReturnType<typeof vi.fn>>;
}

// A fixture card, typed as a Card (the fixture's first card, cast because noUncheckedIndexedAccess is on).
const fixtureCard = () => loadFixture().cards[0] as Card;

const labels = (commands: Command[]) => commands.map((c) => c.label);

describe('buildCommands', () => {
  beforeEach(() => {
    clearFinished();
    vi.mocked(postJson).mockReset();
  });

  it('lists the board commands first, Agents only when the runner is enabled', () => {
    const base = { ...loadFixture(), runner: undefined } as BoardState;
    expect(labels(buildCommands(base, deps())).slice(0, 3)).toEqual(['Tải lại sprint', 'Báo cáo', 'Tiến trình']);
    expect(labels(buildCommands(base, deps()))).not.toContain('Agents');

    const withRunner = { ...base, runner: { enabled: true, actions: [], running: [] } } as unknown as BoardState;
    expect(labels(buildCommands(withRunner, deps())).slice(0, 4)).toEqual(['Tải lại sprint', 'Báo cáo', 'Agents', 'Tiến trình']);
  });

  it('gives the task commands per card, and worktree / progress / Jira only when the card has them', () => {
    const state = loadFixture();
    const card = { ...fixtureCard(), key: 'ABC-1', title: 'Hello', worktree: false, hasLog: false, url: null };
    const cmds = buildCommands({ ...state, cards: [card] }, deps());
    const task = cmds.filter((c) => c.group === 'Task').map((c) => c.label);
    expect(task).toEqual(['ABC-1 · Hello', 'Log giờ ABC-1']);

    const full = { ...card, worktree: true, hasLog: true, url: 'https://jira.example/browse/ABC-1' };
    const all = buildCommands({ ...state, cards: [full] }, deps()).filter((c) => c.group === 'Task');
    expect(labels(all)).toEqual(['ABC-1 · Hello', 'Log giờ ABC-1', 'Xem diff ABC-1', 'Xem tiến độ ABC-1', 'Mở Jira ABC-1']);
  });

  it('skips the Jira command for an unsafe URL', () => {
    const state = loadFixture();
    const card = { ...fixtureCard(), key: 'ABC-2', url: 'javascript:alert(1)' };
    expect(labels(buildCommands({ ...state, cards: [card] }, deps()))).not.toContain('Mở Jira ABC-2');
  });

  it('runs the card commands through the deps', () => {
    const state = loadFixture();
    const card = { ...fixtureCard(), key: 'ABC-3', worktree: true, hasLog: true, url: 'https://jira.example/x' };
    const d = deps();
    const cmds = buildCommands({ ...state, cards: [card] }, d);
    const byId = (id: string) => cmds.find((c) => c.id === id);
    byId('task:ABC-3:focus')?.run();
    byId('task:ABC-3:worklog')?.run();
    byId('task:ABC-3:diff')?.run();
    byId('task:ABC-3:progress')?.run();
    byId('task:ABC-3:jira')?.run();
    expect(d.focusCard).toHaveBeenCalledWith('ABC-3');
    expect(d.open).toHaveBeenCalledWith({ kind: 'worklog', key: 'ABC-3' });
    expect(d.open).toHaveBeenCalledWith({ kind: 'diff', key: 'ABC-3' });
    expect(d.open).toHaveBeenCalledWith({ kind: 'progress', key: 'ABC-3' });
    expect(d.openUrl).toHaveBeenCalledWith('https://jira.example/x');
  });

  it('Tải lại sprint posts /api/refresh and toasts the reply like the header button', async () => {
    vi.mocked(postJson).mockResolvedValueOnce({ ok: true, syncing: false });
    const d = deps();
    const refresh = buildCommands(loadFixture(), d).find((c) => c.id === 'board:refresh');
    refresh?.run();
    await vi.waitFor(() => expect(d.toast).toHaveBeenCalledWith('Đã tải lại sprint', { ok: true }));
    expect(postJson).toHaveBeenCalledWith('/api/refresh', {});
  });

  it('toasts the reason when the refresh fails', async () => {
    vi.mocked(postJson).mockResolvedValueOnce({ ok: false, reason: 'Jira down' });
    const d = deps();
    buildCommands(loadFixture(), d)
      .find((c) => c.id === 'board:refresh')
      ?.run();
    await vi.waitFor(() => expect(d.toast).toHaveBeenCalledWith('Jira down'));
  });
});

describe('filterCommands', () => {
  const cmd = (label: string, hint?: string): Command => ({ id: label, label, hint, group: 'Task', run: () => {} });

  it('matches without accents and maps đ to d', () => {
    expect(normalizeText('Đăng nhập')).toBe('dang nhap');
    const list = [cmd('Sửa đăng nhập'), cmd('Báo cáo')];
    expect(labels(filterCommands(list, 'dang nhap'))).toEqual(['Sửa đăng nhập']);
    expect(labels(filterCommands(list, 'DANG NHAP'))).toEqual(['Sửa đăng nhập']);
    expect(labels(filterCommands(list, 'bao cao'))).toEqual(['Báo cáo']);
  });

  it('matches the card key', () => {
    expect(labels(filterCommands([cmd('Log giờ ABC-101', 'ABC-101'), cmd('Log giờ XYZ-9', 'XYZ-9')], 'abc-1'))).toEqual([
      'Log giờ ABC-101',
    ]);
  });

  it('ranks start of label first, then word start, then anywhere', () => {
    const list = [cmd('Xem log ABC'), cmd('Log giờ ABC'), cmd('Catalog ABC'), cmd('Log')];
    expect(labels(filterCommands(list, 'log'))).toEqual(['Log giờ ABC', 'Log', 'Xem log ABC', 'Catalog ABC']);
  });

  it('returns everything in order for an empty query, nothing for no match', () => {
    const list = [cmd('B'), cmd('A')];
    expect(labels(filterCommands(list, '  '))).toEqual(['B', 'A']);
    expect(filterCommands(list, 'zzz')).toEqual([]);
  });
});
