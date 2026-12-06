import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocLinks } from './DocLinks';
import { loadFixture, WithDialogs } from './test-utils';

const open = vi.fn();
vi.mock('../app/dialog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../app/dialog')>();
  return { ...actual, useDialogActions: () => ({ open }) };
});

type CardData = ReturnType<typeof loadFixture>['cards'][number];

function withDocs(docs: unknown[]): CardData {
  const card = loadFixture().cards.find((c) => c.key === 'ABC-101');
  if (!card) throw new Error('fixture has no ABC-101');
  return { ...card, docs } as CardData;
}

const CONTEXT_DOCS = [
  { label: 'Jira', file: 'context/jira.md', href: null, source: 'context' },
  { label: 'Đặc tả luồng đăng nhập', file: 'context/dac-ta.md', href: 'https://x.atlassian.net/wiki/pages/1', source: 'context' },
  {
    label: 'Trang bị khoá',
    file: 'context/trang-bi-khoa.md',
    href: 'https://x.atlassian.net/wiki/pages/2',
    source: 'context',
    error: 'Không có quyền đọc',
  },
];

describe('DocLinks', () => {
  afterEach(() => {
    cleanup();
    open.mockClear();
  });

  it('shows a context doc as 📘 with its title and a ↗ link to the original page', () => {
    render(
      <WithDialogs>
        <DocLinks card={withDocs([CONTEXT_DOCS[1]])} />
      </WithDialogs>,
    );
    expect(screen.getByRole('button', { name: '📘 Đặc tả luồng đăng nhập' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Mở trang gốc: Đặc tả luồng đăng nhập' });
    expect(link).toHaveAttribute('href', 'https://x.atlassian.net/wiki/pages/1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link).toHaveTextContent('↗');
  });

  it('shows a context doc without href and without ↗ (the Jira doc)', () => {
    render(
      <WithDialogs>
        <DocLinks card={withDocs([CONTEXT_DOCS[0]])} />
      </WithDialogs>,
    );
    expect(screen.getByRole('button', { name: '📘 Jira' })).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows a failed context page as ⚠ with the reason as tooltip, still linked to the original', () => {
    render(
      <WithDialogs>
        <DocLinks card={withDocs(CONTEXT_DOCS)} />
      </WithDialogs>,
    );
    const failed = screen.getByRole('button', { name: '⚠ Trang bị khoá' });
    expect(failed).toHaveAttribute('title', 'Không có quyền đọc');
    expect(screen.getAllByRole('link', { name: /^Mở trang gốc:/ })).toHaveLength(2);
  });

  it('shows the first docs and a +N chip that opens the Tài liệu tab for the rest', () => {
    render(
      <WithDialogs>
        <DocLinks card={withDocs(CONTEXT_DOCS)} limit={1} />
      </WithDialogs>,
    );
    expect(screen.getByRole('button', { name: '📘 Jira' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '📘 Đặc tả luồng đăng nhập' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+2 tài liệu' }));
    expect(open).toHaveBeenCalledWith({ kind: 'doc', key: 'ABC-101', file: 'context/jira.md' });
  });

  it('opens the context file in the doc dialog', () => {
    render(
      <WithDialogs>
        <DocLinks card={withDocs(CONTEXT_DOCS)} />
      </WithDialogs>,
    );
    fireEvent.click(screen.getByRole('button', { name: '📘 Đặc tả luồng đăng nhập' }));
    expect(open).toHaveBeenCalledWith({ kind: 'doc', key: 'ABC-101', file: 'context/dac-ta.md' });
  });

  it('marks a stale agent doc with ⚠ and shows the reason as tooltip', () => {
    render(
      <WithDialogs>
        <DocLinks card={withDocs([{ label: 'PLAN.md', file: 'PLAN.md', stale: 'dựa trên analysis.md cũ' }])} />
      </WithDialogs>,
    );
    const chip = screen.getByRole('button', { name: '⚠ PLAN.md' });
    expect(chip).toHaveAttribute('title', 'dựa trên analysis.md cũ');
    fireEvent.click(chip);
    expect(open).toHaveBeenCalledWith({ kind: 'doc', key: 'ABC-101', file: 'PLAN.md' });
  });

  it('tells an AI doc (✦, dashed) from a project doc (📘, solid) by style', () => {
    render(
      <WithDialogs>
        <DocLinks card={withDocs([{ label: 'analysis.md', file: 'analysis.md' }, CONTEXT_DOCS[0]])} />
      </WithDialogs>,
    );
    expect(screen.getByRole('button', { name: '✦ analysis.md' })).toHaveClass('border-dashed', 'bg-ai');
    const project = screen.getByRole('button', { name: '📘 Jira' });
    expect(project).toHaveClass('border-line-strong');
    expect(project).not.toHaveClass('border-dashed');
  });

  it('does not link a context doc whose href is not http(s)', () => {
    const { container } = render(
      <WithDialogs>
        <DocLinks card={withDocs([{ label: 'Xấu', file: 'context/x.md', href: 'javascript:alert(1)', source: 'context' }])} />
      </WithDialogs>,
    );
    expect(screen.getByRole('button', { name: '📘 Xấu' })).toBeInTheDocument();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
