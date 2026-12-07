import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getJson, postJson } from '../../api/client';
import { ReviewCommentsDialog } from '.';

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  getJson: vi.fn(),
  postJson: vi.fn(),
}));

const getMock = vi.mocked(getJson);
const postMock = vi.mocked(postJson);

const SUGGESTION = 'if (!x) return;';
const PATH_A = 'src/a.ts:12';
const REPLY = {
  event: 'COMMENT',
  summary: 'Có vài điểm cần sửa.',
  comments: [
    { id: 'c1', path: 'src/a.ts', line: 12, severity: 'Major', body: 'Null check missing', suggestion: SUGGESTION },
    { id: 'c2', path: 'src/b.ts', line: 3, severity: 'Nit', body: 'Rename variable' },
  ],
  wrong: [],
  submitted: null,
};

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ReviewCommentsDialog request={{ kind: 'comments', key: 'ABC-101' }} />
    </QueryClientProvider>,
  );
}

// The button label carries the count of comments that would be sent.
const sendButton = (count: number) => screen.findByRole('button', { name: `Gửi lên PR (${count} comment)` });

describe('ReviewCommentsDialog', () => {
  beforeEach(() => {
    getMock.mockReset();
    postMock.mockReset();
    getMock.mockResolvedValue(REPLY);
  });
  afterEach(cleanup);

  it('renders each suggested comment with its place, severity, body and suggestion', async () => {
    renderDialog();

    expect(await screen.findByText(PATH_A)).toBeInTheDocument();
    expect(screen.getByText('Major')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Null check missing')).toBeInTheDocument();
    expect(screen.getByText(SUGGESTION, { selector: 'pre' })).toBeInTheDocument();
    expect(getMock).toHaveBeenCalledWith('/api/review/comments?key=ABC-101', undefined, expect.anything());
  });

  it('unchecking a comment lowers the count on the send button', async () => {
    renderDialog();
    expect(await sendButton(2)).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('checkbox')[1] as HTMLElement);

    expect(await sendButton(1)).toBeInTheDocument();
  });

  it('"Sai" posts the reason for that comment', async () => {
    postMock.mockResolvedValue({ ok: true, wrong: [] });
    renderDialog();
    fireEvent.click(await screen.findByRole('button', { name: `Đánh dấu sai: ${PATH_A}` }));

    fireEvent.change(screen.getByRole('textbox', { name: `Lý do sai: ${PATH_A}` }), { target: { value: '  đã có kiểm tra  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu lý do' }));

    await waitFor(() => expect(postMock).toHaveBeenCalledWith('/api/review/wrong', { key: 'ABC-101', id: 'c1', reason: 'đã có kiểm tra' }));
  });

  it('a dry run shows the preview, and nothing is posted for real until "Xác nhận gửi"', async () => {
    const body = `Null check missing\n\n\`\`\`suggestion\n${SUGGESTION}\n\`\`\``;
    postMock
      .mockResolvedValueOnce({
        ok: true,
        preview: { event: 'COMMENT', body: 'Có vài điểm cần sửa.', comments: [{ path: 'src/a.ts', line: 12, body }], moved: 1 },
      })
      .mockResolvedValueOnce({ ok: true, url: 'https://github.com/o/r/pull/7#pullrequestreview-9', inline: 1, moved: 1 });
    renderDialog();
    fireEvent.click(await sendButton(2));

    expect(await screen.findByText('Xem trước — chưa gửi')).toBeInTheDocument();
    expect(postMock).toHaveBeenCalledTimes(1);
    expect(postMock.mock.calls[0]?.[1]).toMatchObject({ key: 'ABC-101', dryRun: true, comments: expect.any(Array) });
    expect(screen.getByText(/1 comment nằm ngoài diff đã chuyển vào tóm tắt/)).toBeInTheDocument();
    expect(screen.getByText(/Null check missing/, { selector: 'pre' })).toHaveTextContent(SUGGESTION);

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }));

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(2));
    expect(postMock.mock.calls[1]?.[1]).not.toHaveProperty('dryRun');
    expect(await screen.findByRole('link', { name: 'Mở review trên GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/o/r/pull/7#pullrequestreview-9',
    );
  });

  it('"Quay lại" from the preview posts nothing for real', async () => {
    postMock.mockResolvedValueOnce({ ok: true, preview: { event: 'COMMENT', body: 'x', comments: [], moved: 0 } });
    renderDialog();
    fireEvent.click(await sendButton(2));
    await screen.findByText('Xem trước — chưa gửi');

    fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));

    expect(await sendButton(2)).toBeInTheDocument();
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it('a submitted round shows when it was sent and disables sending', async () => {
    getMock.mockResolvedValue({
      ...REPLY,
      submitted: {
        at: '2026-12-06T10:00:00Z',
        url: 'https://github.com/o/r/pull/7#pullrequestreview-9',
        event: 'COMMENT',
        inline: 2,
        moved: 0,
      },
    });
    renderDialog();

    expect(await screen.findByText(/Đã gửi lên PR lúc/)).toBeInTheDocument();
    expect(await sendButton(2)).toBeDisabled();
  });

  it('a server error reason is shown inside the dialog', async () => {
    postMock.mockRejectedValueOnce(new Error('Comment không hợp lệ'));
    renderDialog();
    fireEvent.click(await sendButton(2));

    expect(await screen.findByRole('alert')).toHaveTextContent('Comment không hợp lệ');
  });
});
