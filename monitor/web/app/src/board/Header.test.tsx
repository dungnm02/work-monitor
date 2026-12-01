import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Header } from './Header';
import { JiraBanner } from './JiraBanner';
import { loadFixture, WithDialogs } from './test-utils';

// The report dialog loads /api/report; keep it pending so only the dialog's title is checked here.
vi.mock('../api/client', () => ({ getText: () => new Promise<string>(() => {}) }));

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

  it('shows the report button, which opens the report dialog; agents stay hidden without a runner', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WithDialogs>
          <Header state={loadFixture()} connected />
        </WithDialogs>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('button', { name: /Agents/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Báo cáo/ }));
    expect(await screen.findByText('📋 Báo cáo estimate')).toBeInTheDocument();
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
