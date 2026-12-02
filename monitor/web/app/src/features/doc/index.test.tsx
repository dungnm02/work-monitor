import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocDialog } from './index';

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn() } }));

// The drawer's wide state belongs to DialogHost; here it is set per test.
const drawer = vi.hoisted(() => ({ wide: false }));
vi.mock('../../app/dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../app/dialog')>()),
  useDrawerWide: () => drawer.wide,
}));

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
    drawer.wide = false;
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('shows the title, a loading line, then the markdown of the doc', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response('# Kết quả\n\n- mục một', { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);

    renderDoc();

    expect(screen.getByRole('heading', { name: 'review-findings.md · ABC-101 (chỉ đọc)' })).toBeInTheDocument();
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

  it('shows the table of contents only in wide mode, and a click scrolls to the heading', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('# Kết quả\n\n## Chi tiết\n\n### Sâu\n\nnội dung', { status: 200 }))),
    );
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    drawer.wide = false;
    renderDoc();
    await screen.findByRole('heading', { name: 'Kết quả' });
    expect(screen.queryByRole('navigation', { name: 'Mục lục' })).not.toBeInTheDocument();

    cleanup();
    drawer.wide = true;
    renderDoc();
    const toc = await screen.findByRole('navigation', { name: 'Mục lục' });
    fireEvent.click(within(toc).getByRole('button', { name: 'Chi tiết' }));

    expect(document.getElementById('chi-tiết')).not.toBeNull();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
  });

  it('shows no table of contents for a doc with fewer than two headings, even when wide', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('# Chỉ một\n\nnội dung', { status: 200 }))),
    );
    drawer.wide = true;

    renderDoc();

    expect(await screen.findByRole('heading', { name: 'Chỉ một' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Mục lục' })).not.toBeInTheDocument();
  });
});
