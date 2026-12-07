import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STATE_KEY } from '../../api/useBoardState';
import { loadFixture } from '../../board/test-utils';
import { DocDialog } from './index';

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn() } }));

// jsdom cannot lay out the diff library: the stub shows which file got a DiffView.
vi.mock('@git-diff-view/react', () => ({
  DiffModeEnum: { Split: 3, Unified: 4 },
  DiffView: (props: { data: { newFile: { fileName: string } } }) => <div data-testid="diff-view" data-file={props.data.newFile.fileName} />,
}));

// The drawer's wide state belongs to DialogHost; here it is set per test.
const drawer = vi.hoisted(() => ({ wide: false }));
vi.mock('../../app/dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../app/dialog')>()),
  useDrawerWide: () => drawer.wide,
}));

interface DocVersion {
  sha: string;
  n: number;
  at: string;
  message: string;
}

const VERSIONS: DocVersion[] = [
  { sha: 'bbbbbbb', n: 2, at: '2026-12-05T14:20:00Z', message: 'run 2 · review(design) · ok' },
  { sha: 'aaaaaaa', n: 1, at: '2026-12-05T13:05:00Z', message: 'run 1 · design · ok' },
];
const PATCH =
  'diff --git a/review-findings.md b/review-findings.md\nindex 1..2 100644\n--- a/review-findings.md\n+++ b/review-findings.md\n@@ -1 +1 @@\n-cũ\n+mới\n';

// Routes the API by path: the doc text, one page of versions per skip, the patch.
function stubApi(opts: { doc?: string; versions?: DocVersion[]; diff?: string } = {}) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/doc/versions')) {
      const skip = Number(new URL(url, 'http://x').searchParams.get('skip') ?? 0);
      return Promise.resolve(new Response(JSON.stringify((opts.versions ?? []).slice(skip, skip + 20)), { status: 200 }));
    }
    if (url.startsWith('/api/doc/diff')) return Promise.resolve(new Response(opts.diff ?? '', { status: 200 }));
    if (url.startsWith('/api/doc/decisions')) return Promise.resolve(new Response('{"ok":true,"questions":[],"decisions":{}}'));
    return Promise.resolve(new Response(opts.doc ?? '', { status: 200 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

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
    const fetchMock = stubApi({ doc: '# Kết quả\n\n- mục một' });

    renderDoc();

    expect(screen.getByRole('heading', { name: 'review-findings.md · ABC-101 (chỉ đọc)' })).toBeInTheDocument();
    expect(screen.getByText('Đang tải…')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Kết quả' })).toBeInTheDocument();
    expect(screen.getByText('mục một')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/doc?key=ABC-101&file=review-findings.md', expect.anything());
  });

  it('hides the first-line based-on marker', async () => {
    stubApi({ doc: '<!-- based-on: analysis.md@abc123 -->\n# Kết quả\n\nnội dung' });

    renderDoc();

    expect(await screen.findByRole('heading', { name: 'Kết quả' })).toBeInTheDocument();
    expect(screen.queryByText(/based-on/)).not.toBeInTheDocument();
  });

  it('shows the reading time of the part above ## Chi tiết', async () => {
    stubApi({ doc: `# Kết quả\n\n${Array.from({ length: 476 }, () => 'từ').join(' ')}\n\n## Chi tiết\n\nnội dung` });

    renderDoc();

    expect(await screen.findByText('đọc ~2 phút')).toBeInTheDocument();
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
    stubApi({ doc: '# Kết quả\n\n## Chi tiết\n\n### Sâu\n\nnội dung' });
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
    expect(screen.queryByText('nội dung')).not.toBeInTheDocument();
    fireEvent.click(within(toc).getByRole('button', { name: 'Chi tiết' }));

    expect(await screen.findByText('nội dung')).toBeInTheDocument();
    expect(document.getElementById('chi-tiết')).not.toBeNull();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
  });

  it('marks the TOC entry of the section in view with aria-current', async () => {
    stubApi({ doc: '# Kết quả\n\n## Mục\n\nnội dung' });
    const observe = vi.fn();
    let onIntersect: (entries: { isIntersecting: boolean; target: Element }[]) => void = () => undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof onIntersect) {
          onIntersect = callback;
        }
        observe = observe;
        disconnect() {}
      },
    );
    drawer.wide = true;

    renderDoc();
    const toc = await screen.findByRole('navigation', { name: 'Mục lục' });
    const section = within(toc).getByRole('button', { name: 'Mục' });
    expect(section).not.toHaveAttribute('aria-current');

    act(() => onIntersect([{ isIntersecting: true, target: document.getElementById('mục') as Element }]));

    expect(section).toHaveAttribute('aria-current', 'location');
    expect(observe).toHaveBeenCalledWith(document.getElementById('mục'));
  });

  it('shows no table of contents for a doc with fewer than two headings, even when wide', async () => {
    stubApi({ doc: '# Chỉ một\n\nnội dung' });
    drawer.wide = true;

    renderDoc();

    expect(await screen.findByRole('heading', { name: 'Chỉ một' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Mục lục' })).not.toBeInTheDocument();
  });

  it('hides the version picker when the file has only one version', async () => {
    const fetchMock = stubApi({ doc: '# Chỉ một', versions: VERSIONS.slice(0, 1) });

    renderDoc();

    expect(await screen.findByRole('heading', { name: 'Chỉ một' })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/doc/versions'), expect.anything()));
    expect(screen.queryByRole('combobox', { name: 'Phiên bản' })).not.toBeInTheDocument();
  });

  it('shows the picker from two versions, newest first', async () => {
    stubApi({ doc: '# A', versions: VERSIONS });

    renderDoc();

    const picker = await screen.findByRole('combobox', { name: 'Phiên bản' });
    expect(within(picker).getAllByRole('option')).toHaveLength(2);
    expect(picker).toHaveValue('bbbbbbb');
    expect(within(picker).getByRole('option', { name: /^v2 · review\(design\) ·/ })).toBeInTheDocument();
  });

  it('shows the day and time of each version, and runner statuses in Vietnamese', async () => {
    const versions = [{ sha: 'ccccccc', n: 3, at: '2026-12-05T14:20:00Z', message: 'run 3 · review · needs-fix' }, ...VERSIONS.slice(1)];
    stubApi({ doc: '# A', versions });

    renderDoc();

    const picker = await screen.findByRole('combobox', { name: 'Phiên bản' });
    expect(within(picker).getByRole('option', { name: /^v3 · review · cần sửa · \d{2}\/\d{2} \d{2}:\d{2}$/ })).toBeInTheDocument();
  });

  it('shows an old version with a banner and returns to the latest', async () => {
    const fetchMock = stubApi({ doc: '# A', versions: VERSIONS });

    renderDoc();

    const picker = await screen.findByRole('combobox', { name: 'Phiên bản' });
    fireEvent.change(picker, { target: { value: 'aaaaaaa' } });

    expect(await screen.findByRole('status')).toHaveTextContent('Đang xem bản cũ v1');
    expect(fetchMock).toHaveBeenCalledWith('/api/doc?key=ABC-101&file=review-findings.md&rev=aaaaaaa', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'Về bản mới nhất' }));

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(picker).toHaveValue('bbbbbbb');
    expect(fetchMock).toHaveBeenCalledWith('/api/doc?key=ABC-101&file=review-findings.md', expect.anything());
  });

  it('toggles the diff against the previous version', async () => {
    const fetchMock = stubApi({ doc: '# A', versions: VERSIONS, diff: PATCH });

    renderDoc();

    const toggle = await screen.findByRole('button', { name: 'So với bản trước' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);

    expect(await screen.findByTestId('diff-view')).toHaveAttribute('data-file', 'review-findings.md');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(fetchMock).toHaveBeenCalledWith('/api/doc/diff?key=ABC-101&file=review-findings.md&from=aaaaaaa&to=bbbbbbb', expect.anything());

    fireEvent.click(toggle);
    expect(screen.queryByTestId('diff-view')).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'A' })).toBeInTheDocument();
  });

  it('loads the next page of versions with Xem thêm', async () => {
    const many: DocVersion[] = Array.from({ length: 21 }, (_, i) => ({
      sha: (i + 1).toString(16).padStart(7, '0'),
      n: 21 - i,
      at: '2026-12-05T14:20:00Z',
      message: `run ${21 - i} · design · ok`,
    }));
    const fetchMock = stubApi({ doc: '# A', versions: many });

    renderDoc();

    fireEvent.click(await screen.findByRole('button', { name: 'Xem thêm' }));

    expect(await screen.findByRole('option', { name: /^v1 ·/ })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('skip=20'), expect.anything());
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).not.toBeInTheDocument();
  });

  it('does not ask for versions of a context doc', async () => {
    const fetchMock = stubApi({ doc: '# Jira', versions: VERSIONS });

    renderDoc('context/jira.md');

    expect(await screen.findByRole('heading', { name: 'Jira' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/doc/versions'))).toBe(false);
  });
  it('shows why a stale doc is stale as text, not only in the chip tooltip', async () => {
    stubApi({ doc: '# Kết quả' });
    const state = loadFixture();
    const stale = { label: 'Kết quả', file: 'review-findings.md', stale: 'dựa trên analysis.md cũ' };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(STATE_KEY, { ...state, cards: state.cards.map((c) => (c.key === 'ABC-101' ? { ...c, docs: [stale] } : c)) });
    render(
      <QueryClientProvider client={client}>
        <DocDialog request={{ kind: 'doc', key: 'ABC-101', file: 'review-findings.md' }} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('⚠ dựa trên analysis.md cũ')).toBeInTheDocument();
  });
});
