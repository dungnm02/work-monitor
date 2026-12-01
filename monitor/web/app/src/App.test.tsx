import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App', () => {
  it('renders the placeholder heading and note', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Work Monitor' })).toBeInTheDocument();
    expect(screen.getByText('Bản mới đang xây dựng')).toBeInTheDocument();
  });
});
