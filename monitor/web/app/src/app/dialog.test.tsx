import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DialogHost, DialogProvider, preloadDialogs, useDialog } from './dialog';

// The report dialog loads /api/report; keep it pending so only the dialog's title is checked here.
vi.mock('../api/client', () => ({ getText: () => new Promise<string>(() => {}) }));

// The doc dialog stands in for a real one: it starts work tied to an AbortSignal, as the real features will.
const seen = vi.hoisted(() => ({ aborted: [] as string[] }));
vi.mock('../features/doc', async () => {
  const React = await import('react');
  function DocDialog({ request }: { request: { key: string; file: string } }) {
    const { key, file } = request;
    React.useEffect(() => {
      const controller = new AbortController();
      controller.signal.addEventListener('abort', () => seen.aborted.push(file));
      return () => controller.abort();
    }, [file]);
    return (
      <p>
        tài liệu {file} của {key}
      </p>
    );
  }
  return { DocDialog };
});

function Harness() {
  const { open, close } = useDialog();
  return (
    <>
      <button type="button" onClick={() => open({ kind: 'doc', key: 'ABC-1', file: 'analysis.md' })}>
        mở doc
      </button>
      <button type="button" onClick={() => open({ kind: 'report' })}>
        mở báo cáo
      </button>
      <button type="button" onClick={close}>
        đóng
      </button>
    </>
  );
}

function renderHost() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DialogProvider>
        <Harness />
        <DialogHost />
      </DialogProvider>
    </QueryClientProvider>,
  );
}

describe('preloadDialogs', () => {
  it('requests the doc chunk once: a second call returns the same promise', async () => {
    const first = preloadDialogs();
    expect(preloadDialogs()).toBe(first);
    await expect(first).resolves.toBeDefined();
  });
});

describe('DialogHost', () => {
  // Vitest runs without globals, so Testing Library does not clean up between tests by itself.
  afterEach(cleanup);

  it('passes the whole request, task key included, to the dialog', async () => {
    renderHost();
    fireEvent.click(screen.getByText('mở doc'));
    expect(await screen.findByText('tài liệu analysis.md của ABC-1')).toBeTruthy();
  });

  it('a new request replaces the open dialog and aborts the old one', async () => {
    seen.aborted = [];
    renderHost();

    fireEvent.click(screen.getByText('mở doc'));
    expect(await screen.findByText('tài liệu analysis.md của ABC-1')).toBeInTheDocument();

    fireEvent.click(screen.getByText('mở báo cáo'));
    expect(seen.aborted).toEqual(['analysis.md']);
    expect(screen.queryByText('tài liệu analysis.md của ABC-1')).not.toBeInTheDocument();
    expect(await screen.findByText('📋 Báo cáo estimate')).toBeInTheDocument();
  });

  it('closing aborts the open dialog and removes it', () => {
    seen.aborted = [];
    renderHost();

    fireEvent.click(screen.getByText('mở doc'));
    fireEvent.click(screen.getByText('đóng'));

    expect(seen.aborted).toEqual(['analysis.md']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
