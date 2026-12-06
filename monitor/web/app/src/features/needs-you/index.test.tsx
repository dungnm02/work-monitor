import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { BoardState, Card } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadFixture } from '../../board/test-utils';
import { NeedsYou, needsYouItems } from '.';

const openMock = vi.fn();
vi.mock('../../app/dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../app/dialog')>()),
  useDialogActions: () => ({ open: openMock, close: vi.fn() }),
}));

const base = loadFixture().cards[0] as Card;
const card = (key: string, extra: Partial<Card> = {}): Card => ({ ...base, key, title: `Task ${key}`, ...extra });
const stateWith = (cards: Card[]): BoardState => ({ ...loadFixture(), cards });

describe('needsYouItems', () => {
  it('lists each card once, its reasons in priority order, rows in order of their first reason', () => {
    const cards = [
      card('A-1', { column: 'you', worktree: true, proposals: [{ issue: 'A-2', label: 'Implement', to: 'done' }] }),
      card('A-2', {
        urgent: true,
        hasLog: true,
        column: 'you',
        time: { text: '', label: '', level: 'warn', flags: [{ id: 'done-no-log', level: 'warn', text: '' }] } as Card['time'] & object,
      }),
    ];
    const rows = needsYouItems(cards).map((i) => `${i.key}:${i.tags.map((t) => t.tag).join('+')}`);
    expect(rows).toEqual(['A-2:Agent hỏi quyền+Đến lượt bạn+Done chưa log giờ', 'A-1:Đến lượt bạn+Đề xuất Jira']);
  });

  it('picks the action per row, opening the card when its reasons offer none', () => {
    const cards = [
      card('W-1', { column: 'you', worktree: true, hasLog: true }),
      card('L-1', { column: 'you', hasLog: true }),
      card('N-1', { column: 'you' }),
      card('S-1', { silent: true }),
    ];
    const actions = needsYouItems(cards).map((i) => i.action.label);
    // Rule order: the silent card (Có thể treo) comes before the Đến lượt bạn cards.
    expect(actions).toEqual(['Mở thẻ', 'Xem diff', 'Xem tiến độ', 'Mở thẻ']);
  });

  it('offers the progress view for a running card or one with a newest run', () => {
    const lastRun = {
      action: 'implement',
      endedAt: '2026-12-01T10:00:00Z',
      outcome: 'failed',
      steps: null,
      reason: 'hết phiên',
    };
    const rows = needsYouItems([card('R-1', { silent: true, running: true }), card('L-2', { silent: true, lastRun })]);
    expect(rows.map((i) => i.action.label)).toEqual(['Xem tiến độ', 'Xem tiến độ']);
  });

  it('keeps the action of the first reason that has one', () => {
    const rows = needsYouItems([card('U-1', { urgent: true, hasLog: true, column: 'you', worktree: true })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.action.label).toBe('Xem tiến độ');
    expect(rows[0]?.tags).toHaveLength(2);
  });

  it('gives no item for a card that needs nothing', () => {
    expect(needsYouItems([card('OK-1', { column: 'todo' })])).toEqual([]);
  });
});

describe('NeedsYou', () => {
  beforeEach(() => {
    openMock.mockReset();
    localStorage.clear();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the items and opens the matching dialog from the action button', () => {
    render(<NeedsYou state={stateWith([card('W-1', { column: 'you', worktree: true })])} />);
    const tray = screen.getByRole('complementary', { name: 'Cần bạn' });
    expect(within(tray).getByText('Đến lượt bạn')).toBeInTheDocument();
    fireEvent.click(within(tray).getByRole('button', { name: 'Xem diff · W-1' }));
    expect(openMock).toHaveBeenCalledWith({ kind: 'diff', key: 'W-1' });
  });

  it('collapses to a rail with the count, remembered in localStorage', () => {
    const { unmount } = render(<NeedsYou state={stateWith([card('S-1', { silent: true })])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Thu gọn Cần bạn' }));
    expect(screen.queryByText('Có thể treo')).not.toBeInTheDocument();
    expect(localStorage.getItem('wm.needsYouOpen')).toBe('0');
    unmount();

    render(<NeedsYou state={stateWith([card('S-1', { silent: true })])} />);
    expect(screen.queryByText('Có thể treo')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mở Cần bạn' }));
    expect(screen.getByText('Có thể treo')).toBeInTheDocument();
  });

  it('starts as a rail below the lg breakpoint, until the user chooses', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    render(<NeedsYou state={stateWith([card('S-1', { silent: true })])} />);
    expect(screen.queryByText('Có thể treo')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mở Cần bạn' })).toBeInTheDocument();
  });

  it('shows a small rail when nothing needs the human', () => {
    render(<NeedsYou state={stateWith([card('OK-1', { column: 'todo' })])} />);
    expect(screen.getByText('Không có gì cần bạn')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('scrolls the board card into view when its title is clicked', () => {
    const scrollIntoView = vi.fn();
    const article = document.createElement('article');
    article.dataset.key = 'W-1';
    article.scrollIntoView = scrollIntoView;
    document.body.appendChild(article);
    vi.stubGlobal('CSS', { escape: (s: string) => s });
    render(<NeedsYou state={stateWith([card('W-1', { column: 'you' })])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Task W-1' }));
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
    expect(article.classList.contains('ring-2')).toBe(true);
    vi.unstubAllGlobals();
    article.remove();
  });
});
