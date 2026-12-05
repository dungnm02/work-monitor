import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DialogRequest } from '../../app/dialog';
import { DialogHost, DialogProvider, useDialog } from '../../app/dialog';

const mocks = vi.hoisted(() => ({ getText: vi.fn<(url: string, signal?: AbortSignal) => Promise<string>>() }));
vi.mock('../../api/client', () => ({ getText: mocks.getText }));

// jsdom cannot lay out the diff library: the stub shows which file got a DiffView and in which mode.
vi.mock('@git-diff-view/react', () => ({
  DiffModeEnum: { Split: 3, Unified: 4 },
  DiffView: (props: { data: { newFile: { fileName: string }; hunks: string[] }; diffViewMode: number }) => (
    <div data-testid="diff-view" data-file={props.data.newFile.fileName} data-mode={props.diffViewMode} />
  ),
}));

const LOCK_BODY = '@@ -1 +1 @@\n-"a": 1\n+"a": 2\n';
const SRC = 'diff --git a/src/app.ts b/src/app.ts\nindex 1..2 100644\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-x\n+y\n';
const LOCK = `diff --git a/package-lock.json b/package-lock.json\nindex 1..2 100644\n--- a/package-lock.json\n+++ b/package-lock.json\n${LOCK_BODY}`;

// Opens the request through the real DialogHost, the way the board does.
function Opener({ request }: { request: DialogRequest }) {
  const { open } = useDialog();
  useEffect(() => open(request), [open, request]);
  return null;
}

function renderDialog(request: DialogRequest) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DialogProvider>
        <Opener request={request} />
        <DialogHost />
      </DialogProvider>
    </QueryClientProvider>,
  );
}

describe('DiffDialog', () => {
  beforeEach(() => {
    mocks.getText.mockReset();
    localStorage.clear();
  });
  afterEach(cleanup);

  it('asks the server for the key diff and shows the read-only title', async () => {
    mocks.getText.mockResolvedValue(SRC);
    renderDialog({ kind: 'diff', key: 'ABC-101' });

    expect(await screen.findByText('Diff · ABC-101 (chỉ đọc)')).toBeInTheDocument();
    expect(mocks.getText).toHaveBeenCalledWith('/api/diff?key=ABC-101', expect.anything());
  });

  it('shows head notes above the files and expands a small source file', async () => {
    mocks.getText.mockResolvedValue(`(agent đang chạy — diff chưa xong)\n\n${SRC}`);
    renderDialog({ kind: 'diff', key: 'ABC-1' });

    expect(await screen.findByText('(agent đang chạy — diff chưa xong)')).toBeInTheDocument();
    expect(screen.getByTestId('diff-view')).toHaveAttribute('data-file', 'src/app.ts');
  });

  it('collapses a lockfile by default and mounts its diff only after expanding', async () => {
    mocks.getText.mockResolvedValue(`${SRC}${LOCK}`);
    renderDialog({ kind: 'diff', key: 'ABC-1' });

    const lockRow = await screen.findByRole('button', { name: /package-lock\.json/ });
    expect(lockRow).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByTestId('diff-view')).toHaveLength(1);

    fireEvent.click(lockRow);
    expect(lockRow).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByTestId('diff-view')).toHaveLength(2);
  });

  it('shows the empty message when there is no diff', async () => {
    mocks.getText.mockResolvedValue('');
    renderDialog({ kind: 'diff', key: 'ABC-1' });

    expect(await screen.findByText('Không có thay đổi')).toBeInTheDocument();
  });

  it('shows the server reason when the diff cannot be loaded', async () => {
    mocks.getText.mockRejectedValue(new Error('Task chưa có worktree'));
    renderDialog({ kind: 'diff', key: 'ABC-1' });

    expect(await screen.findByText('Task chưa có worktree')).toBeInTheDocument();
  });

  it('uses the two-column mode by default and remembers the one-column choice', async () => {
    mocks.getText.mockResolvedValue(SRC);
    const first = renderDialog({ kind: 'diff', key: 'ABC-1' });
    await waitFor(() => expect(screen.getByTestId('diff-view')).toHaveAttribute('data-mode', '3'));

    fireEvent.click(screen.getByRole('button', { name: '1 cột' }));
    expect(screen.getByTestId('diff-view')).toHaveAttribute('data-mode', '4');
    expect(localStorage.getItem('wm.diffMode')).toBe('line-by-line');

    first.unmount();
    renderDialog({ kind: 'diff', key: 'ABC-1' });
    await waitFor(() => expect(screen.getByTestId('diff-view')).toHaveAttribute('data-mode', '4'));
  });

  it('shows a new file in one column even in two-column mode, and hides the stat head beside untracked files', async () => {
    const untracked = 'diff --git a/new.txt b/new.txt\nnew file mode 100644 (untracked)\n@@ -0,0 +1 @@\n+x\n';
    mocks.getText.mockResolvedValue(`1 file changed, 1 insertion(+)\n\n${untracked}`);
    renderDialog({ kind: 'diff', key: 'ABC-1' });

    await waitFor(() => expect(screen.getByTestId('diff-view')).toHaveAttribute('data-mode', '4'));
    expect(screen.queryByText('1 file changed, 1 insertion(+)')).not.toBeInTheDocument();
  });
});
