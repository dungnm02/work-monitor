import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Skeleton } from './Skeleton';

describe('Skeleton', () => {
  afterEach(cleanup);

  it('is a busy region with the loading text for screen readers', () => {
    const { container } = render(<Skeleton />);
    expect(container.firstElementChild).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Đang tải…')).toBeInTheDocument();
  });

  it('draws three columns: a title block and 3, 2 and 3 card blocks', () => {
    const { container } = render(<Skeleton />);
    const columns = container.firstElementChild?.children.length ?? 0;
    // One sr-only label, then the three columns.
    expect(columns).toBe(4);
    // Each column has a title block plus its cards (3 + 2 + 3 cards).
    expect(container.querySelectorAll('.animate-pulse')).toHaveLength(3 + 3 + 2 + 3);
  });
});
