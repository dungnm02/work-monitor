import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BoardState } from '@work-monitor/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JiraBanner } from './JiraBanner';
import { loadFixture } from './test-utils';

const { postJson } = vi.hoisted(() => ({ postJson: vi.fn(async () => ({ ok: true })) }));
vi.mock('../api/client', () => ({ postJson }));

const failure = (id: string, key: string, type: 'worklog' | 'transition', text: string) => ({ id, key, type, error: 'lỗi', at: '', text });

function failedState(): BoardState {
  return {
    ...loadFixture(),
    jira: {
      adapter: 'agent',
      error: null,
      failed: 2,
      failures: [
        failure('o1', 'ABC-101', 'worklog', 'Log 1.5h vào ABC-101 thất bại: mất mạng'),
        failure('o2', 'ABC-110', 'transition', 'Chuyển ABC-110 sang Done thất bại: bị khoá'),
      ],
    },
  };
}

describe('JiraBanner failures', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('is collapsed to one line until Xem is pressed', () => {
    render(<JiraBanner state={failedState()} />);
    expect(screen.getByRole('region', { name: '2 việc Jira thất bại' })).toBeInTheDocument();
    expect(screen.queryByText('Log 1.5h vào ABC-101 thất bại: mất mạng')).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Xem' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Ẩn' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByText('Log 1.5h vào ABC-101 thất bại: mất mạng')).toBeInTheDocument();
  });

  it('lists the failed Jira writes with Thử lại and Bỏ qua buttons once opened', () => {
    render(<JiraBanner state={failedState()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xem' }));
    expect(screen.getByText('Log 1.5h vào ABC-101 thất bại: mất mạng')).toBeInTheDocument();
    expect(screen.getByText('Chuyển ABC-110 sang Done thất bại: bị khoá')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Thử lại / })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^Bỏ qua / })).toHaveLength(2);
  });

  it('sends the retry and dismiss requests for the clicked failure', async () => {
    render(<JiraBanner state={failedState()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xem' }));
    fireEvent.click(screen.getByRole('button', { name: /^Thử lại Log 1\.5h/ }));
    await waitFor(() => expect(postJson).toHaveBeenCalledWith('/api/outbox/retry', { id: 'o1' }));
    fireEvent.click(screen.getByRole('button', { name: /^Bỏ qua Chuyển ABC-110/ }));
    await waitFor(() => expect(postJson).toHaveBeenCalledWith('/api/outbox/dismiss', { id: 'o2' }));
  });
});
