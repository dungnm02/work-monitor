import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocDialog } from './index';

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn() } }));

function renderDoc(file = 'review-findings.md') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DocDialog request={{ kind: 'doc', key: 'ABC-101', file }} />
    </QueryClientProvider>,
  );
}

describe('DocDialog', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the title, a loading line, then the markdown of the doc', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response('# Kết quả\n\n- mục một', { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);

    renderDoc();

    expect(screen.getByRole('heading', { name: '📄 review-findings.md · ABC-101 (chỉ đọc)' })).toBeInTheDocument();
    expect(screen.getByText('Đang tải…')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Kết quả' })).toBeInTheDocument();
    expect(screen.getByText('mục một')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/doc?key=ABC-101&file=review-findings.md', expect.anything());
  });

  it('shows the server reason when the doc is not listed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('Không có file này', { status: 404 }))),
    );

    renderDoc('missing.md');

    expect(await screen.findByText('Không có file này')).toBeInTheDocument();
  });
});
