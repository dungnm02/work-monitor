import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

describe('GitHub alerts', () => {
  afterEach(cleanup);

  it('renders the four kinds with their Vietnamese labels and without the marker', () => {
    render(
      <Markdown
        source={[
          '> [!IMPORTANT]',
          '> Q2. Chọn A?',
          '',
          '> [!WARNING]',
          '> Mất dữ liệu khi đóng tab.',
          '',
          '> [!NOTE]',
          '> Giả định API đã có.',
          '',
          '> [!TIP]',
          '> Phần phân tích đã xong.',
        ].join('\n')}
      />,
    );

    expect(screen.getByRole('note', { name: 'Cần bạn quyết' })).toHaveTextContent('Q2. Chọn A?');
    expect(screen.getByRole('note', { name: 'Rủi ro' })).toHaveTextContent('Mất dữ liệu khi đóng tab.');
    expect(screen.getByRole('note', { name: 'Giả định' })).toHaveTextContent('Giả định API đã có.');
    expect(screen.getByRole('note', { name: 'Đã xong' })).toHaveTextContent('Phần phân tích đã xong.');
    expect(screen.queryByText(/\[!IMPORTANT\]/)).not.toBeInTheDocument();
  });

  it('accepts a lower-case marker and keeps inline marks in the body', () => {
    render(<Markdown source={'> [!note]\n> Xem **AC-3** trước.'} />);

    const note = screen.getByRole('note', { name: 'Giả định' });
    expect(note).toHaveTextContent('Xem AC-3 trước.');
    expect(note.querySelector('[data-streamdown="strong"]')).toHaveTextContent('AC-3');
  });

  it('shows an unknown kind as a normal blockquote', () => {
    const { container } = render(<Markdown source={'> [!CAUTION]\n> coi chừng'} />);

    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(container.querySelector('blockquote')).toHaveTextContent('[!CAUTION]');
  });

  it('shows a normal blockquote as before', () => {
    const { container } = render(<Markdown source={'> câu trích dẫn thường'} />);

    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(container.querySelector('blockquote')).toHaveTextContent('câu trích dẫn thường');
  });
});
