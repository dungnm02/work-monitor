import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { DialogHost, DialogProvider, type DialogRequest, useDialog } from '../../app/dialog';
import { ToastProvider } from '../../app/toast';
import { WorklogReminder } from './reminder';
import { resetWorklogStore } from './store';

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

// Draft as /api/worklog-draft answers for ABC-101: the parent card and two phases; Implement is the default target.
function draft(over: Record<string, unknown> = {}) {
  return {
    ok: true,
    key: 'ABC-101',
    date: DATE,
    dates: ['2026-11-30', DATE],
    hours: 0,
    started: null,
    oe: 8,
    logged: 6,
    loggedTotal: null,
    remaining: 3,
    targets: [
      { key: 'ABC-101', label: 'Task (cha)', statusCategory: 'indeterminate', oe: 8, logged: 6, remaining: 3 },
      { key: 'ABC-109', label: 'Implement', statusCategory: 'indeterminate', oe: 4, logged: 2, remaining: 2 },
    ],
    target: 'ABC-109',
    ...over,
  };
}

function Opener({ request }: { request: DialogRequest }) {
  const { open } = useDialog();
  return (
    <button type="button" onClick={() => open(request)}>
      mở giờ
    </button>
  );
}

function renderWorklog(request: DialogRequest = { kind: 'worklog', key: 'ABC-101' }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <DialogProvider>
          <Opener request={request} />
          <DialogHost />
          <WorklogReminder state={undefined} />
        </DialogProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

async function openDialog(request?: DialogRequest) {
  renderWorklog(request);
  await act(async () => screen.getByText('mở giờ').click());
  // The form is enabled once the draft has loaded.
  await screen.findByLabelText('Số giờ *');
  await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Ghi lên Jira' })).toBeEnabled());
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('WorklogDialog', () => {
  beforeEach(() => {
    resetWorklogStore();
    api.getJson.mockReset();
    api.postJson.mockReset();
    api.getJson.mockResolvedValue(draft());
    api.postJson.mockResolvedValue({ ok: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('loads the draft of the card and shows its numbers for the default target', async () => {
    await openDialog();
    expect(api.getJson).toHaveBeenCalledWith('/api/worklog-draft?key=ABC-101', expect.anything(), expect.anything());
    expect(screen.queryByText('⏱ Log giờ · ABC-101')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Log vào')).toHaveValue('ABC-109');
    expect(screen.getByText(/OE 4h · còn 2h/)).toBeInTheDocument();
  });

  it('gives an empty hours field a Vietnamese message, cleared as soon as it is typed in', async () => {
    await openDialog();
    const hours = screen.getByLabelText('Số giờ *') as HTMLInputElement;

    fireEvent.change(hours, { target: { value: '' } });
    fireEvent.invalid(hours);
    expect(hours.validity.customError).toBe(true);

    fireEvent.change(hours, { target: { value: '1' } });
    fireEvent.input(hours);
    expect(hours.validity.customError).toBe(false);
  });

  it('posts the same body as the old board for the same inputs', async () => {
    await openDialog();
    fill('Số giờ *', '1.5');
    fill('Comment', 'review code');
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));

    await vi.waitFor(() => expect(api.postJson).toHaveBeenCalledTimes(1));
    expect(api.postJson).toHaveBeenCalledWith('/api/worklog', {
      key: 'ABC-101',
      target: 'ABC-109',
      date: DATE,
      hours: 1.5,
      remaining: null,
      comment: 'review code',
    });
  });

  it('sends a typed remaining value as a number', async () => {
    await openDialog();
    fill('Số giờ *', '1');
    fill('Đặt lại còn lại (giờ) — để trống: tự tính', '0.5');
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));
    await vi.waitFor(() => expect(api.postJson).toHaveBeenCalled());
    expect(api.postJson.mock.calls[0]?.[1]).toMatchObject({ remaining: 0.5 });
  });

  it('warns above 1.5 × OE of the selected target, not at the limit', async () => {
    await openDialog();
    // Implement: OE 4, logged 2 → the limit is 6 h in total.
    fill('Số giờ *', '4');
    expect(screen.queryByText('⚠ Vượt 1.5× OE')).toBeNull();
    fill('Số giờ *', '4.5');
    expect(screen.getByText('⚠ Vượt 1.5× OE')).toBeInTheDocument();
  });

  it('disables Log while the POST is pending and sends one request for a double click', async () => {
    api.postJson.mockReturnValue(new Promise(() => {}));
    await openDialog();
    fill('Số giờ *', '1');
    const submit = screen.getByRole('button', { name: 'Ghi lên Jira' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Ghi lên Jira' })).toBeDisabled());
    expect(api.postJson).toHaveBeenCalledTimes(1);
  });

  it('shows the server reason and re-enables Log after a failure', async () => {
    api.postJson.mockRejectedValue(new ApiError(400, 'Số giờ phải > 0 và ≤ 12'));
    await openDialog();
    fill('Số giờ *', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Số giờ phải > 0 và ≤ 12');
    expect(screen.getByRole('button', { name: 'Ghi lên Jira' })).toBeEnabled();
  });

  it('keeps Log disabled after a lost answer: the time may already be in Jira', async () => {
    api.postJson.mockRejectedValue(new Error('The operation timed out.'));
    await openDialog();
    fill('Số giờ *', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('có thể đã log, kiểm tra Jira trước khi log lại');
    expect(screen.getByRole('button', { name: 'Ghi lên Jira' })).toBeDisabled();
  });

  it('a partial success (warning in a 200 answer) shows the warning as the result, not an error', async () => {
    api.postJson.mockResolvedValue({ ok: true, warning: 'Đã log vào Jira, nhưng không ghi được event — nháp có thể bị trùng' });
    await openDialog();
    fill('Số giờ *', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));

    expect(await screen.findByText('Đã log vào Jira, nhưng không ghi được event — nháp có thể bị trùng')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByLabelText('Số giờ *')).toBeNull();
  });

  it('agent mode: a queued answer shows the queued text', async () => {
    api.postJson.mockResolvedValue({ ok: true, queued: true });
    await openDialog();
    fill('Số giờ *', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lên Jira' }));
    expect(await screen.findByText('Đã xếp hàng — agent sẽ gửi lên Jira ở lần đồng bộ tới')).toBeInTheDocument();
  });

  it('a date change reloads the draft and keeps remaining and comment', async () => {
    await openDialog();
    fill('Đặt lại còn lại (giờ) — để trống: tự tính', '2');
    fill('Comment', 'giữ nguyên');
    api.getJson.mockResolvedValue(draft({ date: '2026-11-30', hours: 3 }));
    fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: '2026-11-30' } });

    await vi.waitFor(() => expect(screen.getByLabelText('Số giờ *')).toHaveValue(3));
    expect(api.getJson).toHaveBeenLastCalledWith('/api/worklog-draft?key=ABC-101&date=2026-11-30', expect.anything(), expect.anything());
    expect(screen.getByLabelText('Đặt lại còn lại (giờ) — để trống: tự tính')).toHaveValue(2);
    expect(screen.getByLabelText('Comment')).toHaveValue('giữ nguyên');
  });
});
