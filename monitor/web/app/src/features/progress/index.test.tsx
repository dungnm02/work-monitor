import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Card, LastRun, RunProgress } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STATE_KEY } from '../../api/useBoardState';
import { loadFixture } from '../../board/test-utils';
import { ProgressDialog, RunFailure, RunProgress as RunProgressBlock } from '.';

const openMock = vi.fn();
vi.mock('../../app/dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../app/dialog')>()),
  useDialogActions: () => ({ open: openMock, close: vi.fn() }),
}));

const NOW = new Date('2026-12-06T10:00:00Z').getTime();
const minutesAgo = (m: number) => new Date(NOW - m * 60000).toISOString();
const secondsAgo = (s: number) => new Date(NOW - s * 1000).toISOString();

function base(): Card {
  const card = loadFixture().cards.find((c) => c.key === 'ABC-101');
  if (!card) throw new Error('fixture has no ABC-101');
  return card;
}

function running(progress: Partial<RunProgress> = {}): Card {
  return {
    ...base(),
    key: 'ABC-1',
    running: true,
    progress: { action: 'implement', harness: 'claude', startedAt: minutesAgo(2), steps: [], typicalMs: null, ...progress },
  };
}

function renderDialog(card: Card) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(STATE_KEY, { ...loadFixture(), cards: [card] });
  return render(
    <QueryClientProvider client={client}>
      <ProgressDialog request={{ kind: 'progress', key: card.key }} />
    </QueryClientProvider>,
  );
}

describe('RunProgress', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows the reached step and one bar segment per step: done, current, rest', () => {
    const card = running({
      startedAt: minutesAgo(2),
      steps: [
        { step: 1, of: 3, label: 'Đọc PLAN.md', at: minutesAgo(2) },
        { step: 2, of: 3, label: 'Sửa code', at: minutesAgo(1) },
      ],
    });
    render(<RunProgressBlock card={card} />);

    expect(screen.getByText('implement · Bước 2/3 · Sửa code')).toBeInTheDocument();
    expect(screen.getByText('2:00')).toBeInTheDocument();
    const segments = [...screen.getByRole('progressbar').children].map((el) =>
      el.className.includes('wm-now') ? 'current' : el.className.includes('bg-ai-track') ? 'rest' : 'done',
    );
    expect(segments).toEqual(['done', 'current', 'rest']);
  });

  it('estimates from the typical duration when no step is known yet', () => {
    const card = running({ startedAt: minutesAgo(5), typicalMs: 10 * 60000 });
    render(<RunProgressBlock card={card} />);

    expect(screen.getByText('implement · ước chừng 50% · thường mất ~10 phút')).toBeInTheDocument();
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '50');
    expect(bar.firstElementChild).toHaveStyle({ width: '50%' });
  });

  it('turns amber with a warning when the run has gone silent', () => {
    const card = {
      ...running({ startedAt: minutesAgo(3), steps: [{ step: 1, of: 3, label: 'Đọc PLAN.md', at: minutesAgo(3) }] }),
      silent: true,
      lastOutputAt: minutesAgo(3),
    };
    render(<RunProgressBlock card={card} />);

    const text = screen.getByText('Bước 1/3 đứng yên 3 phút · có thể đang treo');
    expect(text.parentElement?.className).toContain('bg-you');
  });

  it('keeps the plain line, with the step label, when the server has no progress yet', () => {
    render(<RunProgressBlock card={{ ...base(), running: true, stepLabel: 'Self test' }} />);
    expect(screen.getByText('Agent đang chạy · Self test')).toBeInTheDocument();
  });
});

describe('RunFailure', () => {
  afterEach(cleanup);

  it('shows the reason with its full text in the title, and the hint under it', () => {
    const lastRun: LastRun = {
      action: 'implement',
      harness: 'claude',
      endedAt: minutesAgo(1),
      outcome: 'failed',
      steps: { step: 1, of: 7 },
      reason: 'claude chưa đăng nhập',
      hint: 'Đăng nhập lại CLI claude rồi chạy lại',
    };
    render(<RunFailure card={{ ...base(), lastRun }} />);

    const reason = screen.getByText('claude chưa đăng nhập');
    expect(reason).toHaveAttribute('title', 'claude chưa đăng nhập');
    expect(screen.getByText('Đăng nhập lại CLI claude rồi chạy lại')).toBeInTheDocument();
  });

  it('shows nothing for a done run', () => {
    const lastRun: LastRun = { action: 'implement', endedAt: minutesAgo(1), outcome: 'done', steps: null };
    const { container } = render(<RunFailure card={{ ...base(), lastRun }} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('ProgressDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    openMock.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('lists the running steps, their durations, the step count and the run time', () => {
    renderDialog(
      running({
        startedAt: secondsAgo(90),
        steps: [
          { step: 1, of: 3, label: 'Đọc PLAN.md', at: secondsAgo(80) },
          { step: 2, of: 3, label: 'Sửa code', at: secondsAgo(30) },
        ],
        typicalMs: 10 * 60000,
      }),
    );

    expect(screen.getByRole('heading', { name: 'implement · ABC-1' })).toBeInTheDocument();
    const subLine = screen.getByText(
      (_, el) => el?.tagName === 'P' && /claude · bắt đầu \d\d:\d\d · đã chạy 1:30 · thường mất ~10 phút/.test(el.textContent ?? ''),
    );
    expect(subLine).toBeInTheDocument();
    expect(screen.getByText('2/3')).toBeInTheDocument();
    expect(screen.getByText('Đọc PLAN.md')).toBeInTheDocument();
    expect(screen.getByText('0:50')).toBeInTheDocument();
    expect(screen.getByText('Sửa code')).toBeInTheDocument();
    expect(screen.getByText((_, el) => el?.tagName === 'SPAN' && /^0:30…$/.test(el.textContent ?? ''))).toBeInTheDocument();
    expect(screen.getByText('Còn 1 bước')).toBeInTheDocument();
  });

  it('shows the estimate bar when the run has no steps', () => {
    renderDialog(running({ startedAt: minutesAgo(5), typicalMs: 10 * 60000 }));
    expect(screen.getByText('ước chừng 50% · thường mất ~10 phút')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  });

  it('a failed run shows the Lỗi badge, the reason and the hint', () => {
    const lastRun: LastRun = {
      action: 'implement',
      harness: 'claude',
      endedAt: minutesAgo(1),
      outcome: 'failed',
      steps: { step: 1, of: 7 },
      reason: 'claude chưa đăng nhập',
      hint: 'Đăng nhập lại CLI claude rồi chạy lại',
    };
    renderDialog({ ...base(), lastRun });

    expect(screen.getByText('Lỗi')).toBeInTheDocument();
    expect(screen.getByText('claude chưa đăng nhập')).toBeInTheDocument();
    expect(screen.getByText('Đăng nhập lại CLI claude rồi chạy lại')).toBeInTheDocument();
  });

  it('a done run shows Xong, the step count, the output and the next step', () => {
    const lastRun: LastRun = {
      action: 'plan',
      harness: 'claude',
      startedAt: secondsAgo(120),
      endedAt: secondsAgo(0),
      outcome: 'done',
      steps: { step: 6, of: 6 },
      output: 'PLAN.md: 5 file cần sửa, 8 test case',
      next: 'Bạn duyệt plan',
    };
    renderDialog({ ...base(), lastRun });

    expect(screen.getByText('Xong')).toBeInTheDocument();
    expect(screen.getByText('claude · 6/6 bước · 2:00')).toBeInTheDocument();
    expect(screen.getByText('PLAN.md: 5 file cần sửa, 8 test case')).toBeInTheDocument();
    expect(screen.getByText('Bước tiếp theo: Bạn duyệt plan')).toBeInTheDocument();
  });

  it('an empty card says no run has happened yet', () => {
    renderDialog({ ...base(), running: false, lastRun: null, hasLog: false });
    expect(screen.getByText('Chưa có lượt chạy nào')).toBeInTheDocument();
  });

  it('opens the raw log only when the card has one', () => {
    renderDialog({ ...base(), running: false, lastRun: null, hasLog: true });
    fireEvent.click(screen.getByRole('button', { name: 'Log thô' }));
    expect(openMock).toHaveBeenCalledWith({ kind: 'log', key: 'ABC-101' });
    cleanup();

    renderDialog({ ...base(), running: false, lastRun: null, hasLog: false });
    expect(screen.queryByRole('button', { name: 'Log thô' })).toBeNull();
  });
});
