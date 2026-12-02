import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Card } from './Card';
import { loadFixture, WithDialogs } from './test-utils';

type CardData = ReturnType<typeof loadFixture>['cards'][number];

function abc101(): CardData {
  const card = loadFixture().cards.find((c) => c.key === 'ABC-101');
  if (!card) throw new Error('fixture has no ABC-101');
  return card;
}

function renderCard(card: CardData) {
  return render(
    <WithDialogs>
      <Card card={card} />
    </WithDialogs>,
  );
}

describe('Card', () => {
  afterEach(cleanup);

  it('marks the current phase in the phase strip', () => {
    renderCard(abc101());
    const current = screen.getByText('Implement').closest('[aria-current="step"]');
    expect(current).not.toBeNull();
    expect(screen.getByText('Analyze')).toBeInTheDocument();
  });

  it.each(['design', 'code'] as const)('names a review card by what it reviews: %s', (reviewKind) => {
    renderCard({ ...abc101(), type: 'review', reviewKind });
    expect(screen.getByText(`Review ${reviewKind}`)).toBeInTheDocument();
  });

  it('opens Jira and Confluence links only with http(s) and safe rel', () => {
    renderCard(abc101());
    const link = screen.getByRole('link', { name: /BA 1/ });
    expect(link).toHaveAttribute('href', 'https://example.atlassian.net/wiki/spaces/ABC/pages/101/SSO-login');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).toContain('noreferrer');
  });

  it('does not render a doc link with a javascript: href (text from Jira is untrusted)', () => {
    const card = { ...abc101(), docs: [{ label: 'Xấu', href: 'javascript:alert(1)' }] };
    const { container } = renderCard(card);
    expect(screen.queryByText(/Xấu/)).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it('a card with Jira proposals opens the transition dialog from its confirm button', async () => {
    const card = { ...abc101(), proposals: [{ issue: 'ABC-109', label: 'Implement', to: 'done' }] };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WithDialogs>
          <Card card={card} />
        </WithDialogs>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xem & xác nhận' }));
    expect(await screen.findByRole('heading', { name: 'Cập nhật trạng thái sub-task · ABC-101' })).toBeInTheDocument();
  });

  it('does not link a phase whose url is not http(s)', () => {
    const card = { ...abc101(), phases: abc101().phases.map((p) => ({ ...p, url: 'javascript:alert(1)' })) };
    const { container } = renderCard(card);
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(within(container).getByText('Implement')).toBeInTheDocument();
  });
});
