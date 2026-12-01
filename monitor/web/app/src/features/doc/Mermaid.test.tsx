import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));
vi.mock('mermaid', () => ({ default: mermaid }));

import { Mermaid } from './Mermaid';

describe('Mermaid', () => {
  beforeEach(() => {
    mermaid.initialize.mockReset();
    mermaid.render.mockReset();
  });
  afterEach(cleanup);

  it('renders the SVG from mermaid.render with strict security and the page theme', async () => {
    mermaid.render.mockResolvedValue({ svg: '<svg data-testid="diagram"><text>Bắt đầu</text></svg>' });

    render(<Mermaid code="flowchart TD; A-->B" />);

    expect(await screen.findByTestId('diagram')).toHaveTextContent('Bắt đầu');
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ startOnLoad: false, securityLevel: 'strict' }));
    expect(mermaid.render).toHaveBeenCalledWith(expect.stringMatching(/^wm-mmd-/), 'flowchart TD; A-->B');
  });

  it('shows the error and the source when mermaid cannot render the code', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error on line 1'));

    const { container } = render(<Mermaid code="flowchart TD; A-->" />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Sơ đồ lỗi: Parse error on line 1');
    expect(container.querySelector('pre')).toHaveTextContent('flowchart TD; A-->');
  });

  it('does not insert a stale SVG after unmount', async () => {
    let resolve!: (value: { svg: string }) => void;
    mermaid.render.mockReturnValue(new Promise((r) => (resolve = r)));

    const { container, unmount } = render(<Mermaid code="flowchart TD; A-->B" />);
    await waitFor(() => expect(mermaid.render).toHaveBeenCalled());
    unmount();
    resolve({ svg: '<svg data-testid="late"></svg>' });

    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector('[data-testid="late"]')).toBeNull();
  });
});
