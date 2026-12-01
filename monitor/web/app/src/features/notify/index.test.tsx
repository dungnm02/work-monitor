import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { BoardState } from '@work-monitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadFixture } from '../../board/test-utils';
import { NotifyButton, useNotifications } from './index';

type Shown = { title: string; tag?: string; body?: string };
let shown: Shown[] = [];
let permission: NotificationPermission = 'granted';

// A stand-in for the browser's Notification: records what the board shows.
class FakeNotification {
  static get permission() {
    return permission;
  }
  static requestPermission = vi.fn(async () => {
    permission = 'granted';
    return permission;
  });
  constructor(title: string, options?: NotificationOptions) {
    shown.push({ title, tag: options?.tag, body: options?.body });
  }
}

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

function withCards(patch: (cards: BoardState['cards']) => BoardState['cards']): BoardState {
  const base = loadFixture();
  return { ...base, cards: patch(base.cards) };
}

describe('notifications', () => {
  beforeEach(() => {
    shown = [];
    permission = 'granted';
    vi.stubGlobal('Notification', FakeNotification);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows a silent run once, with the same tag as the old board', () => {
    const state = {
      ...loadFixture(),
      runner: {
        enabled: true,
        running: [{ key: 'ABC-101', action: 'analyze', harness: 'claude', startedAt: ago(30), lastOutputAt: ago(12), silent: true }],
      },
    } as unknown as BoardState;
    const { rerender } = renderHook(({ s }) => useNotifications(s), { initialProps: { s: state } });
    expect(shown).toEqual([{ title: '⚠ ABC-101 có thể treo', tag: 'silent-ABC-101', body: 'analyze · không có output 12 phút' }]);
    rerender({ s: { ...state } });
    expect(shown).toHaveLength(1);
  });

  it('shows a stalled AI prompt once per card and since', () => {
    const stalled = withCards((cards) =>
      cards.map((c) => (c.key === 'ABC-101' ? { ...c, since: '2026-12-01T01:00:00Z', stall: { minutes: 9 } } : c)),
    ) as BoardState;
    const { rerender } = renderHook(({ s }) => useNotifications(s), { initialProps: { s: stalled } });
    rerender({ s: stalled });
    expect(shown).toEqual([{ title: '⚠ ABC-101 AI có thể treo', tag: 'stall-ABC-101', body: 'chưa có tin 9 phút' }]);
  });

  it('tells the user when a card moves into Chờ bạn, not on the first load', () => {
    const before = withCards((cards) => cards.map((c) => (c.key === 'ABC-102' ? { ...c, column: 'doing' } : c)));
    const after = withCards((cards) =>
      cards.map((c) => (c.key === 'ABC-102' ? { ...c, column: 'you', step: 'Review', reason: 'Cần quyết định' } : c)),
    );
    const { rerender } = renderHook(({ s }) => useNotifications(s), { initialProps: { s: before } });
    expect(shown.filter((s) => s.title.includes('chờ bạn'))).toHaveLength(0);
    rerender({ s: after });
    expect(shown).toContainEqual({ title: '🙋 ABC-102 chờ bạn', tag: 'ABC-102', body: 'Review · Cần quyết định' });
  });

  it('shows nothing and raises no error when permission is denied', () => {
    permission = 'denied';
    const state = withCards((cards) => cards.map((c) => (c.key === 'ABC-101' ? { ...c, stall: { minutes: 9 } } : c))) as BoardState;
    expect(() => renderHook(({ s }) => useNotifications(s), { initialProps: { s: state } })).not.toThrow();
    expect(shown).toHaveLength(0);
  });

  it('the bell asks for permission and shows the answer', async () => {
    permission = 'default';
    render(<NotifyButton />);
    fireEvent.click(screen.getByRole('button', { name: '🔔 Bật thông báo' }));
    expect(await screen.findByRole('button', { name: '🔔 Đã bật' })).toBeInTheDocument();
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
  });

  it('the bell says so when permission was refused', () => {
    permission = 'denied';
    render(<NotifyButton />);
    expect(screen.getByRole('button', { name: '🔕 Bị chặn' })).toBeInTheDocument();
  });

  it('the bell is disabled where the browser has no notifications', () => {
    vi.unstubAllGlobals();
    cleanup();
    const had = 'Notification' in window;
    if (had) delete (window as { Notification?: unknown }).Notification;
    render(<NotifyButton />);
    expect(screen.getByRole('button', { name: /Bật thông báo/ })).toBeDisabled();
  });
});
