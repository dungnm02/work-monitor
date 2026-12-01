import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
    expect(mermaid.render).toHaveBeenCalledWith(expect.any(String), 'flowchart TD; A-->B');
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
});
