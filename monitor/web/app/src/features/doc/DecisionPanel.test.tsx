import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DecisionPanel } from './DecisionPanel';

interface Saved {
  choice: string;
  note: string;
  question: string;
  at: string;
}

const QUESTIONS = [
  { id: 'q1', text: 'Có dùng cache không?' },
  { id: 'q2', text: 'Có cần đăng nhập SSO?' },
];

// GET answers with the saved decisions; POST echoes the answer into them, as the server does.
function stubApi(saved: Record<string, Saved> = {}) {
  const posted: Record<string, string>[] = [];
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== 'POST') {
      return new Response(JSON.stringify({ ok: true, questions: QUESTIONS, decisions: saved }), { status: 200 });
    }
    const body = JSON.parse(String(init.body)) as Record<string, string>;
    posted.push(body);
    const decisions = {
      ...saved,
      [body.id ?? '']: { choice: body.choice ?? '', note: body.note ?? '', question: '', at: '2026-12-07T10:00:00Z' },
    };
    return new Response(JSON.stringify({ ok: true, decisions }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { posted };
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DecisionPanel docKey="ABC-101" file="analysis.md" />
    </QueryClientProvider>,
  );
}

describe('DecisionPanel', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('lists each question with the three choices', async () => {
    stubApi();

    renderPanel();

    expect(await screen.findByText('Có dùng cache không?')).toBeInTheDocument();
    expect(screen.getByText('Có cần đăng nhập SSO?')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Giữ giả định' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Sửa' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Gửi BA' })).toHaveLength(2);
  });

  it('a click saves the choice and shows it as a chip', async () => {
    const { posted } = stubApi();
    renderPanel();
    const [firstRow] = await screen.findAllByRole('listitem');

    fireEvent.click(within(firstRow as HTMLElement).getByRole('button', { name: 'Giữ giả định' }));

    expect(await screen.findByText('✓ Giữ')).toBeInTheDocument();
    expect(posted).toEqual([{ key: 'ABC-101', file: 'analysis.md', id: 'q1', choice: 'keep', note: '' }]);
    expect(within(firstRow as HTMLElement).getByRole('button', { name: 'Giữ giả định' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('Sửa opens a note, and Lưu saves it as the change', async () => {
    const { posted } = stubApi();
    renderPanel();
    const [, secondRow] = await screen.findAllByRole('listitem');
    const row = within(secondRow as HTMLElement);

    fireEvent.click(row.getByRole('button', { name: 'Sửa' }));
    fireEvent.change(row.getByRole('textbox', { name: 'Nội dung sửa' }), { target: { value: 'Có, qua SSO nội bộ' } });
    fireEvent.click(row.getByRole('button', { name: 'Lưu' }));

    expect(await screen.findByText('✎ Sửa: Có, qua SSO nội bộ')).toBeInTheDocument();
    expect(posted).toEqual([{ key: 'ABC-101', file: 'analysis.md', id: 'q2', choice: 'change', note: 'Có, qua SSO nội bộ' }]);
  });

  it('a saved choice comes back as a pressed button and a chip', async () => {
    stubApi({ q2: { choice: 'ask-ba', note: '', question: 'Có cần đăng nhập SSO?', at: '2026-12-07T09:00:00Z' } });

    renderPanel();

    expect(await screen.findByText('↗ Gửi BA')).toBeInTheDocument();
    const [, secondRow] = screen.getAllByRole('listitem');
    expect(within(secondRow as HTMLElement).getByRole('button', { name: 'Gửi BA' })).toHaveAttribute('aria-pressed', 'true');
  });
});
