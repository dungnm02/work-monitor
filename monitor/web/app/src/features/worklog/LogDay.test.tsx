import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { LogDayButton } from './LogDay';

const api = vi.hoisted(() => ({
  getJson: vi.fn<(url: string, schema?: unknown, signal?: AbortSignal) => Promise<unknown>>(),
  postJson: vi.fn<(url: string, body: unknown, signal?: AbortSignal) => Promise<unknown>>(),
}));
vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  getJson: api.getJson,
  postJson: api.postJson,
}));

const DATE = '2026-12-01';
const ITEMS = [
  { key: 'ABC-101', title: 'Login page', hours: 1.5, started: '2026-12-01T09:00:00.000Z', jiraHours: 2 },
  { key: 'ABC-105', title: 'Export CSV', hours: 0.25, started: '2026-12-01T11:00:00.000Z', jiraHours: 0 },
];

function renderLogDay() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <LogDayButton />
    </QueryClientProvider>,
  );
}

// Opens the dialog from its button and waits for its heading (the rows load separately).
async function openLogDay() {
  fireEvent.click(screen.getByRole('button', { name: 'Log ngày' }));
  await screen.findByRole('heading', { name: 'Log ngày' });
}

async function openWithRows() {
  renderLogDay();
  await openLogDay();
  await screen.findByLabelText('Giờ ABC-101');
}

describe('LogDay', () => {
  beforeEach(() => {
    api.getJson.mockReset();
    api.postJson.mockReset();
    api.getJson.mockResolvedValue({ date: DATE, items: ITEMS });
    api.postJson.mockResolvedValue({ ok: true });
  });
  afterEach(cleanup);

  it("lists the day's cards, checked, with the hours prefilled, and totals the checked ones", async () => {
    await openWithRows();
    expect(api.getJson).toHaveBeenCalledWith('/api/worklog-day', expect.anything(), expect.anything());
    expect(screen.getByLabelText('Chọn ABC-101')).toBeChecked();
    expect(screen.getByLabelText('Giờ ABC-101')).toHaveValue(1.5);
    expect(screen.getByLabelText('Ghi chú ABC-105')).toHaveAttribute('placeholder', 'Export CSV');
    expect(screen.getByTitle('Đã log trên Jira ngày này')).toHaveTextContent('Jira 2h');
    expect(screen.queryByLabelText('Đã log trên Jira ABC-105')).toBeNull();
    expect(screen.getByText('Tổng 1.75h · 2 mục')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Chọn ABC-105'));
    expect(screen.getByText('Tổng 1.5h · 1 mục')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ghi 1 mục lên Jira' })).toBeEnabled();
  });

  it('an empty day says why and how drafts appear, offers no send and one close button', async () => {
    api.getJson.mockResolvedValue({ date: DATE, items: [] });
    renderLogDay();
    await openLogDay();
    expect(
      await screen.findByText('Chưa có giờ nháp cho ngày này. Giờ nháp được tạo khi agent chạy hoặc khi bạn bấm Giờ trên thẻ.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /lên Jira/ })).toBeNull();
    expect(screen.getByLabelText('Ngày')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Đóng' })).toHaveLength(1);
  });

  it('another date loads that day', async () => {
    await openWithRows();
    fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: '2026-11-30' } });
    await vi.waitFor(() =>
      expect(api.getJson).toHaveBeenLastCalledWith('/api/worklog-day?date=2026-11-30', expect.anything(), expect.anything()),
    );
  });

  it("sends the checked cards one at a time, each to itself with the work dialog's body", async () => {
    const answers: Array<() => void> = [];
    api.postJson.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve({ ok: true }))));
    await openWithRows();

    fireEvent.click(screen.getByRole('button', { name: 'Ghi 2 mục lên Jira' }));
    await vi.waitFor(() => expect(api.postJson).toHaveBeenCalledTimes(1));
    expect(api.postJson.mock.calls[0]?.[1]).toEqual({
      key: 'ABC-101',
      target: 'ABC-101',
      date: DATE,
      hours: 1.5,
      remaining: null,
      comment: '',
    });
    expect(screen.getByRole('button', { name: 'Ghi 2 mục lên Jira' })).toBeDisabled();

    await act(async () => answers[0]?.());
    await vi.waitFor(() => expect(api.postJson).toHaveBeenCalledTimes(2));
    expect(api.postJson.mock.calls[1]?.[1]).toMatchObject({ key: 'ABC-105', hours: 0.25 });
    await act(async () => answers[1]?.());

    expect(await screen.findAllByText('✓ Đã log')).toHaveLength(2);
    expect(screen.getByLabelText('Chọn ABC-101')).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Ghi 0 mục lên Jira' })).toBeDisabled();
  });

  it('a failed card keeps its check, and the next click retries only that card', async () => {
    api.postJson.mockRejectedValueOnce(new ApiError(400, 'Số giờ phải > 0 và ≤ 12')).mockResolvedValue({ ok: true });
    await openWithRows();

    fireEvent.click(screen.getByRole('button', { name: 'Ghi 2 mục lên Jira' }));
    expect(await screen.findByText('Số giờ phải > 0 và ≤ 12')).toBeInTheDocument();
    expect(await screen.findByText('✓ Đã log')).toBeInTheDocument();
    expect(screen.getByLabelText('Chọn ABC-101')).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Ghi 1 mục lên Jira' }));
    await vi.waitFor(() => expect(api.postJson).toHaveBeenCalledTimes(3));
    expect(api.postJson.mock.calls[2]?.[1]).toMatchObject({ key: 'ABC-101' });
  });

  it('a lost answer locks its card: the time may already be in Jira, so it is not sent again', async () => {
    api.postJson.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ ok: true });
    await openWithRows();

    fireEvent.click(screen.getByRole('button', { name: 'Ghi 2 mục lên Jira' }));
    expect(await screen.findByText(/có thể đã log/)).toBeInTheDocument();
    expect(screen.getByLabelText('Chọn ABC-101')).not.toBeChecked();
    expect(screen.getByLabelText('Chọn ABC-101')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Ghi 0 mục lên Jira' })).toBeDisabled();
    expect(api.postJson).toHaveBeenCalledTimes(2);
  });
});
