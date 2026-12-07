import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Board } from './Board';
import { renderCounts } from './Card';
import { loadFixture, WithDialogs } from './test-utils';

describe('Board', () => {
  afterEach(() => {
    cleanup();
    renderCounts.clear();
    localStorage.clear();
  });

  it('shows the columns in state order, each with its card count', () => {
    const state = loadFixture();
    const { container } = render(
      <WithDialogs>
        <Board state={state} />
      </WithDialogs>,
    );

    const sections = [...container.querySelectorAll('section[data-col]')];
    expect(sections.map((s) => s.getAttribute('data-col'))).toEqual(state.columns);

    const counts = Object.fromEntries(
      sections.map((s) => [s.getAttribute('data-col'), within(s as HTMLElement).queryAllByRole('article').length]),
    );
    // Xong is folded by default, so its card is not rendered yet.
    expect(counts).toEqual({ todo: 3, ai: 0, you: 0, doing: 2, done: 0 });
  });

  it('folds empty columns and Xong into rails; Mở cột Xong shows Xong and remembers it', () => {
    const { container } = render(
      <WithDialogs>
        <Board state={loadFixture()} />
      </WithDialogs>,
    );
    const section = (col: string) => container.querySelector(`section[data-col="${col}"]`) as HTMLElement;
    expect(within(section('ai')).queryByText('Tính vào slot')).toBeNull();
    expect(within(section('doing')).getByText('Tính vào slot')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mở cột Xong' }));
    expect(within(section('done')).getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Thu gọn' })).toBeInTheDocument();
    expect(localStorage.getItem('wm.doneOpen')).toBe('1');
  });

  it('shows each card with its key, title, phase strip and doc buttons', () => {
    render(
      <WithDialogs>
        <Board state={loadFixture()} />
      </WithDialogs>,
    );
    const card = screen.getByText('ABC-101').closest('article') as HTMLElement;
    expect(within(card).getByText('Màn hình đăng nhập bằng SSO')).toBeInTheDocument();
    expect(within(card).getByText('Implement')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /analysis\.md/ })).toBeInTheDocument();
  });

  it('puts cards with a risk first, the most red hunks first; the rest keep their order', () => {
    const state = loadFixture();
    const [first, second, third] = state.cards.filter((c) => c.column === 'todo');
    if (!first || !second || !third) throw new Error('fixture needs three todo cards');
    const risks = new Map([
      [first.key, { red: 1, hunks: 3, minutes: 10 }],
      [second.key, { red: 4, hunks: 2, minutes: 30 }],
    ]);
    const cards = state.cards.map((c) => (risks.has(c.key) ? { ...c, risk: risks.get(c.key) } : c));
    const { container } = render(
      <WithDialogs>
        <Board state={{ ...state, cards }} />
      </WithDialogs>,
    );

    const todo = container.querySelector('section[data-col="todo"]') as HTMLElement;
    const keys = within(todo)
      .getAllByRole('article')
      .map((a) => a.getAttribute('data-key'));
    expect(keys).toEqual([second.key, first.key, third.key]);
  });

  it('a doc button opens the doc dialog', async () => {
    // The doc request never settles here: only the dialog's heading is checked.
    vi.stubGlobal('fetch', () => new Promise<Response>(() => {}));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WithDialogs>
          <Board state={loadFixture()} />
        </WithDialogs>
      </QueryClientProvider>,
    );
    const card = screen.getByText('ABC-101').closest('article') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: /analysis\.md/ }));
    // The doc dialog is a lazy chunk (Streamdown); its first import can take over the default 1 s under a loaded test run.
    expect(await screen.findByRole('heading', { name: 'analysis.md · ABC-101 (chỉ đọc)' }, { timeout: 5000 })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('an SSE-style update re-renders only the card whose data changed', () => {
    const base = loadFixture();
    const { rerender } = render(
      <WithDialogs>
        <Board state={base} />
      </WithDialogs>,
    );
    renderCounts.clear();

    // New objects with the same content for ABC-102, a changed title for ABC-101.
    const next = { ...base, cards: base.cards.map((c) => (c.key === 'ABC-101' ? { ...c, title: 'Đổi tiêu đề' } : { ...c })) };
    rerender(
      <WithDialogs>
        <Board state={next} />
      </WithDialogs>,
    );

    expect(renderCounts.get('ABC-101') ?? 0).toBeGreaterThan(0);
    expect(renderCounts.get('ABC-102') ?? 0).toBe(0);
    expect(screen.getByText('Đổi tiêu đề')).toBeInTheDocument();
  });
});
