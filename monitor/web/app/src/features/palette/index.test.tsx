import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogHost, DialogProvider } from '../../app/dialog';
import { ToastProvider } from '../../app/toast';
import { loadFixture } from '../../board/test-utils';
import { CommandPalette } from './index';

// The palette's own dialog host stands in for the board: a command that opens a dialog shows it here.
function renderPalette() {
  const state = loadFixture();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <DialogProvider>
          <CommandPalette state={state} />
          <DialogHost />
        </DialogProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const openPalette = () => act(() => void fireEvent.keyDown(window, { key: 'k', ctrlKey: true }));
const search = () => screen.getByRole('combobox', { name: 'Tìm lệnh' });
const options = () => screen.queryAllByRole('option');

describe('CommandPalette', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    cleanup();
  });

  it('opens with Ctrl+K and closes with Escape', () => {
    renderPalette();
    expect(screen.queryByRole('dialog')).toBeNull();
    openPalette();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens with Cmd+K too, and ignores a key event another handler already took', () => {
    renderPalette();
    act(() => void fireEvent.keyDown(window, { key: 'k', metaKey: true }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    cleanup();
    renderPalette();
    const handled = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true });
    handled.preventDefault();
    act(() => void window.dispatchEvent(handled));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('filters by the query and shows the empty text when nothing matches', () => {
    renderPalette();
    openPalette();
    fireEvent.change(search(), { target: { value: 'zzzz' } });
    expect(options()).toHaveLength(0);
    expect(screen.getByText('Không có lệnh nào')).toBeInTheDocument();
    fireEvent.change(search(), { target: { value: 'bao cao' } });
    // A card title also contains "báo cáo", so it ranks after the board command.
    expect(options()[0]?.textContent).toBe('Báo cáo');
  });

  it('moves the selection with the arrow keys, wrapping at the ends', () => {
    renderPalette();
    openPalette();
    const selected = () => options().find((o) => o.getAttribute('aria-selected') === 'true')?.textContent;
    expect(selected()).toBe('Tải lại sprint');
    fireEvent.keyDown(search(), { key: 'ArrowDown' });
    expect(selected()).toBe('Báo cáo');
    fireEvent.keyDown(search(), { key: 'ArrowUp' });
    fireEvent.keyDown(search(), { key: 'ArrowUp' });
    expect(selected()).toBe(options().at(-1)?.textContent);
  });

  it('Enter runs the selected command and closes the palette', () => {
    renderPalette();
    openPalette();
    fireEvent.change(search(), { target: { value: 'log giờ' } });
    fireEvent.keyDown(search(), { key: 'ArrowDown' });
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(screen.queryByRole('dialog', { name: 'Tìm lệnh' })).toBeNull();
    expect(screen.getByRole('dialog', { name: '⏱ Log giờ' })).toBeInTheDocument();
  });

  it('Enter during IME composition does not run a command', () => {
    renderPalette();
    openPalette();
    fireEvent.keyDown(search(), { key: 'Enter', isComposing: true });
    expect(screen.getByRole('dialog', { name: 'Tìm lệnh' })).toBeInTheDocument();
  });

  it('shows the Board and Task headings, and a click runs the command', () => {
    renderPalette();
    openPalette();
    expect(screen.getByText('Board')).toBeInTheDocument();
    expect(screen.getByText('Task')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'Báo cáo' }));
    expect(screen.getByRole('dialog', { name: 'Báo cáo' })).toBeInTheDocument();
  });
});
