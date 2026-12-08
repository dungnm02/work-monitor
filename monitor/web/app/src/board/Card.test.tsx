import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Card } from './Card';
import { MissingList } from './MissingFields';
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

  it('shows the risk chip of a review card with its red hunks and minutes', () => {
    renderCard({ ...abc101(), type: 'review', risk: { red: 2, hunks: 5, minutes: 20 } });
    expect(screen.getByRole('img', { name: 'Rủi ro: 2 hunk đỏ trên 5, ước lượng 20 phút' })).toHaveTextContent('🔴 2 · ~20m');
  });

  const missing = [
    {
      issue: 'ABC-108',
      label: 'Design',
      url: 'https://jira.example/browse/ABC-108',
      items: [{ field: 'design', level: 'warn' as const, reason: 'Thiếu Design (link Confluence)' }],
    },
    {
      issue: 'ABC-112',
      label: 'Review Implement — ABC-095 Dark mode',
      url: 'https://jira.example/browse/ABC-112',
      items: [{ field: 'pr', level: 'block' as const, reason: 'Thiếu PR (link pull request)' }],
    },
  ];

  it('warns with a ⚠ chip that names the sub-tasks and fields, and turns ⛔ with a block item', () => {
    renderCard({ ...abc101(), missing: [missing[0]!] });
    expect(screen.getByText('⚠ Thiếu: 1 mục')).toBeInTheDocument();
    expect(screen.getByLabelText('Design (ABC-108): Thiếu Design (link Confluence)')).toBeInTheDocument();
    cleanup();

    renderCard({ ...abc101(), missing });
    expect(screen.getByText('⛔ Thiếu: 2 mục')).toBeInTheDocument();
    expect(screen.getByLabelText(/Review Implement — ABC-095 Dark mode \(ABC-112\): Thiếu PR/)).toBeInTheDocument();
  });

  it('lists the missing fields per sub-task in the drawer, with a safe Jira link', () => {
    render(
      <WithDialogs>
        <MissingList missing={missing} />
      </WithDialogs>,
    );
    expect(screen.getByRole('heading', { name: 'Thiếu trong description' })).toBeInTheDocument();
    expect(screen.getByText('Thiếu Design (link Confluence)')).toBeInTheDocument();
    expect(screen.getByText('Thiếu PR (link pull request)')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'Mở trên Jira' });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
      expect(link.getAttribute('href')).toMatch(/^https:\/\/jira\.example\/browse\//);
    }
  });

  it('does not link a missing sub-task whose url is not http(s)', () => {
    const bad = [{ ...missing[0]!, url: 'javascript:alert(1)' }];
    render(
      <WithDialogs>
        <MissingList missing={bad} />
      </WithDialogs>,
    );
    expect(screen.queryByRole('link', { name: 'Mở trên Jira' })).toBeNull();
    expect(screen.getByText('Thiếu Design (link Confluence)')).toBeInTheDocument();
  });

  it('shows the coverage line as a chip, in the warn tone while the tour is incomplete', () => {
    const line = '3 hunk · 🔴 0/1 · 🟢 0 (verify pass) · 🟡 1 chưa xử lý';
    renderCard({ ...abc101(), coverage: { line, complete: false } });
    expect(screen.getByLabelText(line)).toHaveClass('text-warn');
    expect(screen.getByText(line)).toBeInTheDocument();
    cleanup();

    renderCard({ ...abc101(), coverage: { line, complete: true } });
    expect(screen.getByLabelText(line)).toHaveClass('text-muted');
    expect(screen.getByLabelText(line)).not.toHaveClass('text-warn');
  });

  it('shows a waiting chip with the reason and its age in hours or days', () => {
    const since = new Date(Date.now() - 3 * 3600e3).toISOString();
    renderCard({ ...abc101(), waiting: { reason: 'Chờ review PR', since } });
    const chip = screen.getByTitle('Chờ review PR');
    expect(chip).toHaveTextContent('Đang chờ · Chờ review PR · 3 giờ');
    cleanup();

    const days = new Date(Date.now() - 2 * 864e5).toISOString();
    renderCard({ ...abc101(), waiting: { reason: 'Chờ BA trả lời', since: days } });
    expect(screen.getByTitle('Chờ BA trả lời')).toHaveTextContent('Đang chờ · Chờ BA trả lời · 2 ngày');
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
