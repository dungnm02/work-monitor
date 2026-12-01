import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ToastFn, ToastProvider, useToast } from './toast';

// Hands the toast function of the provider to the test.
const captured: { toast?: ToastFn } = {};
function Grab() {
  captured.toast = useToast();
  return null;
}

function Harness({ text, ok }: { text: string; ok?: boolean }) {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast(text, ok === undefined ? undefined : { ok })}>
      bật thông báo
    </button>
  );
}

function renderToast(text: string, ok?: boolean) {
  return render(
    <ToastProvider>
      <Harness text={text} ok={ok} />
    </ToastProvider>,
  );
}

describe('ToastProvider', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows an error as role=alert by default', () => {
    renderToast('Lỗi thử');
    fireEvent.click(screen.getByText('bật thông báo'));
    expect(screen.getByRole('alert')).toHaveTextContent('Lỗi thử');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows an ok message as role=status', () => {
    renderToast('Đã lưu skill', true);
    fireEvent.click(screen.getByText('bật thông báo'));
    expect(screen.getByRole('status')).toHaveTextContent('Đã lưu skill');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('hides itself after 5 s', () => {
    vi.useFakeTimers();
    renderToast('Lỗi thử');
    fireEvent.click(screen.getByText('bật thông báo'));
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows one message at a time: a newer one replaces the older and restarts the 5 s', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Grab />
      </ToastProvider>,
    );
    const show = captured.toast as ToastFn;
    act(() => show('Một', { ok: true }));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    act(() => show('Hai'));
    expect(screen.queryByText('Một')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Hai');
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Hai');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('useToast outside the provider fails loudly', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Harness text="x" />)).toThrow(/ToastProvider/);
  });
});
