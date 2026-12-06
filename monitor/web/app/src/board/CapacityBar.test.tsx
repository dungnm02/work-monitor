import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CapacityBar } from './CapacityBar';
import { loadFixture } from './test-utils';

describe('CapacityBar', () => {
  afterEach(cleanup);

  it('shows no warning badge when the week has no warnings', () => {
    const capacity = loadFixture().capacity;
    if (!capacity) throw new Error("fixture has no capacity");
    const cap = { ...capacity, warnings: [] };
    render(<CapacityBar cap={cap} />);
    expect(screen.queryByLabelText(/cảnh báo capacity/)).toBeNull();
  });

  it('names the logged total as this week', () => {
    const capacity = loadFixture().capacity;
    if (!capacity) throw new Error("fixture has no capacity");
    render(<CapacityBar cap={{ ...capacity, logged: 3.5 }} />);
    expect(screen.getByText('đã log tuần này 3.5h')).toBeInTheDocument();
  });
});
