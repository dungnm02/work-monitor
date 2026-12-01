import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Header } from './Header';
import { JiraBanner } from './JiraBanner';
import { loadFixture, WithDialogs } from './test-utils';

describe('Header and banners', () => {
  afterEach(cleanup);

  it('shows the sprint, the slot counts and the capacity warnings', () => {
    render(
      <WithDialogs>
        <Header state={loadFixture()} connected />
      </WithDialogs>,
    );
    expect(screen.getByText(/Sprint 48 \(mock\)/)).toBeInTheDocument();
    expect(screen.getByText('Slot 2/2 · Review 1/1')).toBeInTheDocument();
    expect(screen.getByText('⚠ OE đã nhận vượt capacity')).toBeInTheDocument();
  });

  it('shows the report button, which opens the report dialog; agents stay hidden without a runner', () => {
    render(
      <WithDialogs>
        <Header state={loadFixture()} connected />
      </WithDialogs>,
    );
    expect(screen.queryByRole('button', { name: /Agents/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Báo cáo/ }));
    expect(screen.getByText('Đang xây dựng')).toBeInTheDocument();
  });

  it('shows the Jira error in a banner', () => {
    const state = { ...loadFixture(), jira: { adapter: 'rest', error: 'Hết hạn token' } };
    render(<JiraBanner state={state} />);
    expect(screen.getByText('Không tải được Jira (rest): Hết hạn token')).toBeInTheDocument();
  });

  it('renders nothing for the Jira banner when there is no error', () => {
    const { container } = render(<JiraBanner state={loadFixture()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
