import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import type { DialogRequest } from '../../app/dialog';
import { DialogHost, DialogProvider, useDialog } from '../../app/dialog';

const api = vi.hoisted(() => ({
  getJson: vi.fn<(url: string, schema?: unknown, signal?: AbortSignal) => Promise<unknown>>(),
  getText: vi.fn<(url: string, signal?: AbortSignal) => Promise<string>>(),
  postJson: vi.fn<(url: string, body: unknown, signal?: AbortSignal) => Promise<unknown>>(),
}));
vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  getJson: api.getJson,
  getText: api.getText,
  postJson: api.postJson,
}));

// The mermaid diagram is the doc's Markdown, which loads mermaid lazily: the stub shows the source it was given.
vi.mock('../doc/Markdown', () => ({
  Markdown: ({ source }: { source: string }) => <div data-testid="diagram">{source}</div>,
}));

const KEY = 'PR-7';
const TOUR = {
  purpose: 'Thêm bộ đếm lượt xem',
  groups: [
    {
      id: 'g1',
      title: 'Kiểu dữ liệu',
      why: 'Trước: chưa có kiểu.',
      mermaid: null,
      hunks: [
        { file: 'src/types.ts', newStart: 1, label: 'red', reason: 'Hợp đồng mới' },
        { file: 'src/types.ts', newStart: 40, label: 'yellow', reason: 'Không có trong diff' },
      ],
    },
    {
      id: 'g2',
      title: 'Đổi tên',
      why: '',
      mermaid: 'flowchart TD; A-->B',
      hunks: [{ file: 'src/a.ts', newStart: 10, label: 'green', reason: 'Đổi tên biến' }],
    },
  ],
};
const LINE_BEFORE = '2 hunk · 🔴 0/1 · 🟢 0 (verify pass) · 🟡 1 chưa xử lý';
const LINE_AFTER = '2 hunk · 🔴 1/1 · 🟢 1 (verify pass) · 🟡 0 chưa xử lý';
const TOUR_REPLY = {
  ok: true,
  tour: TOUR,
  state: { understood: [], raised: [], coverage: {} },
  coverage: { line: LINE_BEFORE, complete: false },
  verify: null,
};

const DIFF = [
  'diff --git a/src/types.ts b/src/types.ts',
  'index 1..2 100644',
  '--- a/src/types.ts',
  '+++ b/src/types.ts',
  '@@ -1 +1 @@',
  '-type A = 1',
  '+type A = 2',
  'diff --git a/src/a.ts b/src/a.ts',
  'index 1..2 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -10 +10 @@',
  '-let old = 1',
  '+let name = 1',
  '',
].join('\n');

// Opens the request through the real DialogHost, the way the board does.
function Opener({ request }: { request: DialogRequest }) {
  const { open } = useDialog();
  useEffect(() => open(request), [open, request]);
  return null;
}

function renderTour() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DialogProvider>
        <Opener request={{ kind: 'tour', key: KEY }} />
        <DialogHost />
      </DialogProvider>
    </QueryClientProvider>,
  );
}

describe('TourDialog', () => {
  beforeEach(() => {
    api.getJson.mockReset();
    api.getText.mockReset();
    api.postJson.mockReset();
    api.getJson.mockResolvedValue(TOUR_REPLY);
    api.getText.mockResolvedValue(DIFF);
  });
  afterEach(cleanup);

  it('shows the purpose, the progress and the groups in order with their labels', async () => {
    renderTour();

    expect(await screen.findByText('Thêm bộ đếm lượt xem')).toBeInTheDocument();
    expect(screen.getByText('Đã hiểu 0/2 nhóm')).toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
    expect(headings).toEqual(['Mục đích', '1. Kiểu dữ liệu', '2. Đổi tên']);
    expect(screen.getByText('🔴 Tự đọc')).toBeInTheDocument();
    expect(screen.getByText('🟡 Đọc lướt')).toBeInTheDocument();
    expect(screen.getByText('🟢 Lặt vặt')).toBeInTheDocument();
    expect(screen.getByTestId('diagram')).toHaveTextContent('flowchart TD; A-->B');
  });

  it('the Đã hiểu box posts its group and counts it', async () => {
    api.postJson.mockResolvedValue({ ok: true, state: { understood: ['g1'], raised: [], coverage: {} } });
    renderTour();

    const [firstGroupBox] = await screen.findAllByRole('checkbox', { name: 'Đã hiểu' });
    fireEvent.click(firstGroupBox as HTMLElement);

    await waitFor(() =>
      expect(api.postJson).toHaveBeenCalledWith('/api/review/tour', { key: KEY, understood: { group: 'g1', value: true } }),
    );
    expect(await screen.findByText('Đã hiểu 1/2 nhóm')).toBeInTheDocument();
  });

  it('raise toggles a 🟢 hunk to 🔴 and back', async () => {
    api.postJson
      .mockResolvedValueOnce({ ok: true, state: { understood: [], raised: ['src/a.ts:10'], coverage: {} } })
      .mockResolvedValueOnce({ ok: true, state: { understood: [], raised: [], coverage: {} } });
    renderTour();

    fireEvent.click(await screen.findByRole('button', { name: 'Nâng lên 🔴' }));

    expect(await screen.findByText('🔴 Tự đọc (đã nâng)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nâng lên 🔴' })).toHaveAttribute('aria-pressed', 'true');
    expect(api.postJson).toHaveBeenLastCalledWith('/api/review/tour', { key: KEY, raise: { hunk: 'src/a.ts:10', value: true } });

    fireEvent.click(screen.getByRole('button', { name: 'Nâng lên 🔴' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Nâng lên 🔴' })).toHaveAttribute('aria-pressed', 'false'));
    expect(api.postJson).toHaveBeenLastCalledWith('/api/review/tour', { key: KEY, raise: { hunk: 'src/a.ts:10', value: false } });
    expect(screen.getByText('🟢 Lặt vặt')).toBeInTheDocument();
  });

  it('shows the diff lines of the hunks the diff has, and none for the others', async () => {
    renderTour();

    expect(await screen.findByText('+type A = 2')).toBeInTheDocument();
    expect(screen.getByText('+let name = 1')).toBeInTheDocument();
    expect(screen.getByText('Không có trong diff')).toBeInTheDocument();
    expect(screen.getAllByText(/^[+-]/)).toHaveLength(4);
  });

  it('the Đã review toggle posts its hunk, shows it pressed, and a second click clears it', async () => {
    api.postJson
      .mockResolvedValueOnce({
        ok: true,
        state: { understood: [], raised: [], coverage: { 'src/types.ts:1': { state: 'human', at: 'now' } } },
      })
      .mockResolvedValueOnce({ ok: true, state: { understood: [], raised: [], coverage: {} } });
    renderTour();

    fireEvent.click((await screen.findAllByRole('button', { name: 'Đã review' }))[0] as HTMLElement);

    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Đã review' })[0]).toHaveAttribute('aria-pressed', 'true'));
    expect(api.postJson).toHaveBeenLastCalledWith('/api/review/tour', { key: KEY, cover: { hunk: 'src/types.ts:1', state: 'human' } });
    expect(screen.getByText('Đã đọc')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Đã review' })[0] as HTMLElement);

    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Đã review' })[0]).toHaveAttribute('aria-pressed', 'false'));
    expect(api.postJson).toHaveBeenLastCalledWith('/api/review/tour', { key: KEY, cover: { hunk: 'src/types.ts:1', state: null } });
  });

  it('Chạy verify posts the run, shows its result and log tail, and reads the coverage again', async () => {
    const verified = { ok: true, code: 0, command: 'npm test', head: 'abc', at: '2026-12-07T10:00:00.000Z', tail: 'TAIL-LOG' };
    api.getJson
      .mockResolvedValueOnce(TOUR_REPLY)
      .mockResolvedValueOnce({ ...TOUR_REPLY, coverage: { line: LINE_AFTER, complete: true }, verify: verified });
    api.postJson.mockResolvedValue({ ok: true, verify: verified });
    renderTour();

    expect(await screen.findByText(LINE_BEFORE)).toBeInTheDocument();
    expect(screen.getByText('Chưa phủ đủ — chuyển Done chỉ cảnh báo')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Chạy verify' }));

    expect(await screen.findByText(/✅ pass/)).toBeInTheDocument();
    expect(api.postJson).toHaveBeenCalledWith('/api/review/verify', { key: KEY });
    expect(screen.getByText('npm test')).toBeInTheDocument();
    expect(screen.getByText('TAIL-LOG')).toBeInTheDocument();
    expect(await screen.findByText(LINE_AFTER)).toBeInTheDocument();
    expect(screen.getByText('🟢 verify pass')).toBeInTheDocument();
  });

  it('shows Đang verify… while the run is going', async () => {
    api.postJson.mockReturnValue(new Promise(() => {}));
    renderTour();

    fireEvent.click(await screen.findByRole('button', { name: 'Chạy verify' }));

    expect(await screen.findByRole('button', { name: 'Đang verify…' })).toBeDisabled();
  });

  it('shows the server reason inline when a verify run is refused', async () => {
    api.postJson.mockRejectedValue(new ApiError(409, 'PR-7 đang chạy verify'));
    renderTour();

    fireEvent.click(await screen.findByRole('button', { name: 'Chạy verify' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('PR-7 đang chạy verify');
  });

  it('shows the server reason inline when the tour cannot be loaded', async () => {
    api.getJson.mockRejectedValue(new ApiError(404, 'Thẻ PR-7 chưa có tour'));
    renderTour();

    expect(await screen.findByRole('alert')).toHaveTextContent('Thẻ PR-7 chưa có tour');
  });
});
