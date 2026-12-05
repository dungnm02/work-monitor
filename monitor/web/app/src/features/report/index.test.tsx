import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogHost, DialogProvider, type DialogRequest, useDialog } from '../../app/dialog';

const api = vi.hoisted(() => ({ getText: vi.fn<(url: string, signal?: AbortSignal) => Promise<string>>() }));
vi.mock('../../api/client', () => ({ getText: api.getText }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

function Opener({ request, label }: { request: DialogRequest; label: string }) {
  const { open } = useDialog();
  return (
    <button type="button" onClick={() => open(request)}>
      {label}
    </button>
  );
}

function renderReport() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DialogProvider>
        <Opener request={{ kind: 'report' }} label="mở báo cáo" />
        <DialogHost />
      </DialogProvider>
    </QueryClientProvider>,
  );
}

describe('ReportDialog', () => {
  beforeEach(() => {
    api.getText.mockReset();
    api.getText.mockResolvedValue('Báo cáo mẫu\nABC-101: 3h');
  });
  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('shows the report text and says it was copied when the clipboard accepts it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    setClipboard(writeText);
    renderReport();

    await act(async () => screen.getByText('mở báo cáo').click());

    expect(await screen.findByText('Đã copy vào clipboard')).toBeInTheDocument();
    expect(screen.getByText(/ABC-101: 3h/)).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('Báo cáo mẫu\nABC-101: 3h');
    expect(api.getText).toHaveBeenCalledWith('/api/report', expect.anything());
  });

  it('says the copy failed when the clipboard rejects, and keeps the text selectable', async () => {
    setClipboard(() => Promise.reject(new Error('blocked')));
    renderReport();

    await act(async () => screen.getByText('mở báo cáo').click());

    expect(await screen.findByText('Chưa copy được — chọn và copy tay')).toBeInTheDocument();
    expect(screen.getByText(/ABC-101: 3h/).tagName).toBe('PRE');
  });

  it('treats a missing clipboard API as a failed copy', async () => {
    Reflect.deleteProperty(navigator, 'clipboard');
    renderReport();

    await act(async () => screen.getByText('mở báo cáo').click());

    expect(await screen.findByText('Chưa copy được — chọn và copy tay')).toBeInTheDocument();
  });

  it('the Copy button copies the report again and shows the new result', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockRejectedValueOnce(new Error('blocked')).mockResolvedValue(undefined);
    setClipboard(writeText);
    renderReport();

    await act(async () => screen.getByText('mở báo cáo').click());
    expect(await screen.findByText('Chưa copy được — chọn và copy tay')).toBeInTheDocument();

    await act(async () => screen.getByRole('button', { name: 'Copy' }).click());

    expect(await screen.findByText('Đã copy vào clipboard')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it('ignores a clipboard result that arrives after the dialog closed', async () => {
    const copy = deferred<void>();
    const writeText = vi.fn(() => copy.promise);
    setClipboard(writeText);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderReport();

    await act(async () => screen.getByText('mở báo cáo').click());
    await screen.findByText(/ABC-101: 3h/);
    expect(writeText).toHaveBeenCalledTimes(1);

    // Close the dialog while the clipboard call is still pending.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(screen.queryByText(/ABC-101: 3h/)).not.toBeInTheDocument();

    await act(async () => {
      copy.reject(new Error('late'));
      await copy.promise.catch(() => {});
    });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('shows the server reason when the report cannot be loaded', async () => {
    api.getText.mockRejectedValue(new Error('Không tải được'));
    setClipboard(() => Promise.resolve());
    renderReport();

    await act(async () => screen.getByText('mở báo cáo').click());

    expect(await screen.findByText('Không tải được')).toBeInTheDocument();
    expect(screen.queryByText('Đã copy vào clipboard')).not.toBeInTheDocument();
  });
});

// A doc opened after the report: its dialog stands in for the real one, and the late copy must not reach it.
const docSeen = vi.hoisted(() => ({ opened: 0 }));
vi.mock('../doc', async () => {
  const React = await import('react');
  function DocDialog() {
    React.useEffect(() => {
      docSeen.opened += 1;
    }, []);
    return <p>tài liệu</p>;
  }
  return { DocDialog };
});

describe('ReportDialog then a doc', () => {
  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('a clipboard result that lands after the doc opened does not touch the doc dialog', async () => {
    api.getText.mockResolvedValue('Báo cáo mẫu');
    const copy = deferred<void>();
    setClipboard(() => copy.promise);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <DialogProvider>
          <Opener request={{ kind: 'report' }} label="mở báo cáo" />
          <Opener request={{ kind: 'doc', key: 'ABC-101', file: 'analysis.md' }} label="mở doc" />
          <DialogHost />
        </DialogProvider>
      </QueryClientProvider>,
    );

    await act(async () => screen.getByText('mở báo cáo').click());
    await screen.findByText('Báo cáo mẫu');
    await act(async () => screen.getByText('mở doc').click());
    expect(screen.getByText('tài liệu')).toBeInTheDocument();

    await act(async () => {
      copy.resolve();
      await copy.promise;
    });
    expect(screen.getByText('tài liệu')).toBeInTheDocument();
    expect(screen.queryByText(/Báo cáo estimate/)).not.toBeInTheDocument();
    expect(docSeen.opened).toBe(1);
  });
});
