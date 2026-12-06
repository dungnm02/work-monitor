import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));
const mermaidImported = vi.hoisted(() => vi.fn());
vi.mock('mermaid', () => {
  mermaidImported();
  return { default: mermaid };
});

// jsdom has no IntersectionObserver; Streamdown's mermaid block waits for one before drawing.
vi.stubGlobal(
  'IntersectionObserver',
  class {
    private readonly callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback;
    }
    observe() {
      // Fires on observe, not in the constructor: Streamdown's callback reads the observer variable it is assigned to.
      this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    unobserve() {
      return;
    }
    disconnect() {
      return;
    }
    takeRecords() {
      return [];
    }
  },
);

import { Markdown } from './Markdown';

describe('Markdown', () => {
  beforeEach(() => {
    mermaid.initialize.mockReset();
    mermaid.render.mockReset();
    mermaidImported.mockClear();
  });
  afterEach(cleanup);

  it('renders GFM tables, nested lists and task lists', () => {
    const { container } = render(
      <Markdown
        source={['| Mục | Trạng thái |', '| --- | --- |', '| Login | ok |', '', '- cha', '  - con', '', '- [x] xong', '- [ ] chưa'].join(
          '\n',
        )}
      />,
    );

    expect(container.querySelector('table')).not.toBeNull();
    expect(screen.getByRole('cell', { name: 'ok' })).toBeInTheDocument();
    expect(container.querySelectorAll('ul ul li')).toHaveLength(1);
    const boxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toBeChecked();
    expect(boxes[1]).not.toBeChecked();
  });

  it('renders a table with a fullscreen button', () => {
    render(<Markdown source={'| Mục | Trạng thái |\n| --- | --- |\n| Login | ok |'} />);

    expect(screen.getByRole('button', { name: 'Phóng to' })).toBeInTheDocument();
  });

  it('gives headings the same de-duplicated ids across sections', () => {
    render(<Markdown source={'# A\n\ntext\n## A\n\n### A\n'} />);

    // The markdown h1/h2/h3 render one level lower (h3/h4/h5), see Markdown.tsx.
    expect(screen.getByRole('heading', { name: 'A', level: 3 })).toHaveAttribute('id', 'a');
    expect(screen.getByRole('heading', { name: 'A', level: 4 })).toHaveAttribute('id', 'a-2');
    expect(screen.getByRole('heading', { name: 'A', level: 5 })).toHaveAttribute('id', 'a-3');
  });

  it('gives a setext and a quoted heading their ids in render order', () => {
    const { container } = render(<Markdown source={'Setext\n===\n\n> ## Trong quote\n\n## Sau'} />);

    expect(Array.from(container.querySelectorAll('h3, h4, h5')).map((heading) => heading.id)).toEqual(['setext', 'trong-quote', 'sau']);
  });

  it('shows raw HTML as text and never creates a script element', () => {
    const { container } = render(<Markdown source={'trước <script>alert(1)</script> sau'} />);

    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });

  it('renders http(s) links as new-tab links with noopener', () => {
    render(<Markdown source={'[Trang](https://example.com/x)'} />);

    const link = screen.getByRole('link', { name: 'Trang' });
    expect(link).toHaveAttribute('href', 'https://example.com/x');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows a javascript: link as plain text, not a link', () => {
    const { container } = render(<Markdown source={'[bấm](javascript:alert(1))'} />);

    expect(screen.queryByRole('link')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('bấm');
  });

  it('never loads an image: the alt text and the URL are shown, with no img element', () => {
    const { container } = render(<Markdown source={'Ảnh: ![sơ đồ](https://example.com/a.png)'} />);

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('sơ đồ');
    expect(screen.getByRole('link', { name: 'https://example.com/a.png' })).toHaveAttribute('href', 'https://example.com/a.png');
  });

  it('shows a relative image URL as plain text, not a link', () => {
    const { container } = render(<Markdown source={'![logo](./logo.png)'} />);

    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.textContent).toContain('./logo.png');
  });

  it('renders a mermaid block as a diagram', async () => {
    mermaid.render.mockResolvedValue({ svg: '<svg data-testid="diagram"></svg>' });

    render(<Markdown source={'# Luồng\n\n```mermaid\nflowchart TD; A-->B\n```\n'} />);

    expect(await screen.findByTestId('diagram')).toBeInTheDocument();
    expect(mermaid.render).toHaveBeenCalledWith(expect.any(String), 'flowchart TD; A-->B\n');
    expect(mermaid.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'default',
        flowchart: { useMaxWidth: false },
        sequence: { useMaxWidth: false },
      }),
    );
  });

  it('does not load mermaid when the document has no mermaid block', async () => {
    render(<Markdown source={'# Chỉ văn bản\n\n```ts\nconst a = 1;\n```\n'} />);

    await waitFor(() => expect(screen.getByText('const a = 1;')).toBeInTheDocument());
    expect(mermaidImported).not.toHaveBeenCalled();
  });

  it('shows a broken mermaid block as an error box and keeps the rest of the document', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error'));

    render(<Markdown source={'Trước\n\n```mermaid\nflowchart TD; A-->\n```\n\nSau'} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Sơ đồ lỗi: Parse error');
    expect(screen.getByText('Trước')).toBeInTheDocument();
    expect(screen.getByText('Sau')).toBeInTheDocument();
  });

  it('collapses the part from ## Chi tiết behind a button that names the sub-section count', () => {
    render(<Markdown source={'# A\n\nTRƯỚC\n\n## Chi tiết\n\n### Một\n\nNỘI DUNG RIÊNG\n\n### Hai\n'} />);

    expect(screen.getByText('TRƯỚC')).toBeInTheDocument();
    expect(screen.queryByText('NỘI DUNG RIÊNG')).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Xem chi tiết (2 mục)' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggle);

    expect(screen.getByText('NỘI DUNG RIÊNG')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ẩn chi tiết' })).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Ẩn chi tiết' }));
    expect(screen.queryByText('NỘI DUNG RIÊNG')).not.toBeInTheDocument();
  });

  it('omits the count when the collapsed part has no ### heading', () => {
    render(<Markdown source={'# A\n\n## Chi tiết\n\nchỉ văn bản'} />);

    expect(screen.getByRole('button', { name: 'Xem chi tiết' })).toBeInTheDocument();
  });

  it('renders a doc without ## Chi tiết in full, with no toggle', () => {
    render(<Markdown source={'# A\n\n## B\n\nNỘI DUNG'} />);

    expect(screen.getByText('NỘI DUNG')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /chi tiết/i })).not.toBeInTheDocument();
  });

  it('does not treat ## Chi tiết inside a code fence as the split', () => {
    render(<Markdown source={'# A\n\n```md\n## Chi tiết\n```\n\nNỘI DUNG SAU'} />);

    expect(screen.getByText('NỘI DUNG SAU')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /chi tiết/i })).not.toBeInTheDocument();
  });

  it('highlights a ts code block with hljs token spans', async () => {
    const { container } = render(<Markdown source={'```ts\nconst x: number = 1;\n```'} />);

    await waitFor(() => expect(container.querySelector('.hljs-keyword')).toHaveTextContent('const'));
    expect(container.querySelector('.hljs-number')).toHaveTextContent('1');
  });

  it('leaves a code block of an unknown language as plain text', async () => {
    const { container } = render(<Markdown source={'```unobtainium\nconst x = 1;\n```'} />);

    await waitFor(() => expect(container.textContent).toContain('const x = 1;'));
    expect(container.querySelector('[class*="hljs-"]')).toBeNull();
  });
});

describe('Markdown in sections', () => {
  // 40 sections of about 1 KB: the first paint holds about 16 KB of them.
  const big = Array.from({ length: 40 }, (_, i) => `## Mục ${i}\n\nSECTION_${i} ${'x'.repeat(1000)}\n`).join('\n');

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('first paint shows the first section and not the last one', () => {
    const { container } = render(<Markdown source={big} />);

    expect(container.textContent).toContain('SECTION_0 ');
    expect(container.textContent).not.toContain('SECTION_39 ');
  });

  it('after the idle batches run, every section is rendered', () => {
    const { container } = render(<Markdown source={big} />);

    act(() => {
      vi.runAllTimers();
    });

    for (let i = 0; i < 40; i += 1) expect(container.textContent).toContain(`SECTION_${i} `);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unmounting cancels the pending batches', () => {
    const { unmount } = render(<Markdown source={big} />);
    expect(vi.getTimerCount()).toBe(1);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });

  it('a new source drops the old batches and shows its own first section', () => {
    const { container, rerender } = render(<Markdown source={big} />);
    rerender(<Markdown source={'## Mới\n\nNỘI DUNG MỚI'} />);

    expect(container.textContent).toContain('NỘI DUNG MỚI');
    expect(container.textContent).not.toContain('SECTION_0 ');
    expect(vi.getTimerCount()).toBe(0);
  });
});
