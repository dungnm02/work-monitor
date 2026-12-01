import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Capacity } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, postJson } from '../../api/client';
import { loadFixture } from '../../board/test-utils';
import { DaysOff } from '.';

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  postJson: vi.fn(),
}));

const postMock = vi.mocked(postJson);

// The fixture week is 2026-11-30 (Monday): T2 30/11 … T6 04/12.
function cap(daysOff: string[] = []): Capacity {
  const capacity = loadFixture().capacity;
  if (!capacity) throw new Error('fixture has no capacity');
  return { ...capacity, daysOff };
}

const boxes = () => screen.getAllByRole('checkbox') as HTMLInputElement[];
const box = (i: number) => boxes()[i] as HTMLElement;

describe('DaysOff', () => {
  beforeEach(() => {
    postMock.mockReset();
  });
  afterEach(cleanup);

  it('shows Monday to Friday of the capacity week, ticking the saved days off', () => {
    render(<DaysOff cap={cap(['2026-12-02'])} />);
    expect(boxes().map((b) => b.value)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
    expect(boxes().map((b) => b.checked)).toEqual([false, false, true, false, false]);
    expect(screen.getByText('T4 02/12')).toBeInTheDocument();
    expect(boxes()[0]).toHaveAttribute('data-act', 'day-off');
  });

  it('saves the ticked days as one POST', async () => {
    postMock.mockResolvedValue({ ok: true });
    render(<DaysOff cap={cap()} />);
    fireEvent.click(box(1));
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock).toHaveBeenCalledWith('/api/days-off', { days: ['2026-12-01'] });
  });

  it('a refused save puts the boxes back to the saved days and shows the reason', async () => {
    postMock.mockRejectedValue(new ApiError(400, 'Ngày nghỉ không hợp lệ (T2–T6 của tuần này)'));
    render(<DaysOff cap={cap(['2026-12-02'])} />);
    fireEvent.click(box(0));
    expect(await screen.findByText('Ngày nghỉ không hợp lệ (T2–T6 của tuần này)')).toBeInTheDocument();
    expect(boxes().map((b) => b.checked)).toEqual([false, false, true, false, false]);
  });
});
