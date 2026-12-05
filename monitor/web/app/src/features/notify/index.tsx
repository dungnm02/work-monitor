import type { BoardState } from '@work-monitor/shared';
import { useEffect, useRef, useState } from 'react';
import { Bell } from '../../app/icons';
import { BTN_SECONDARY } from '../../app/ui';
import { minutesSince } from '../../board/format';

// Browser notifications, with the old board's three kinds and tags. Denied or unsupported notifications are silent.
const supported = (): boolean => typeof Notification !== 'undefined';
const granted = (): boolean => supported() && Notification.permission === 'granted';

function show(title: string, options: NotificationOptions): void {
  try {
    new Notification(title, options);
  } catch {
    // The browser may refuse a notification (outside a user gesture, for example): the board carries on.
  }
}

// Called once by App with each live state. Each alert fires once per run or stall; `tag` lets the browser merge repeats.
export function useNotifications(state: BoardState | undefined): void {
  const silentShown = useRef(new Set<string>()); // `${key}|${run startedAt}`: a run alerts once when it goes silent
  const stallShown = useRef(new Set<string>()); // `${key}|${since}`: a stalled prompt alerts once
  const prevColumn = useRef<Map<string, string> | null>(null);

  useEffect(() => {
    if (!state) return;
    if (granted()) {
      for (const s of state.runner?.enabled ? (state.runner.running ?? []) : []) {
        const id = `${s.key}|${s.startedAt}`;
        if (s.silent && !silentShown.current.has(id)) {
          silentShown.current.add(id);
          show(`⚠ ${s.key} có thể treo`, {
            body: `${s.action} · không có output ${minutesSince(s.lastOutputAt)} phút`,
            tag: `silent-${s.key}`,
          });
        }
      }
      for (const c of state.cards) {
        const id = `${c.key}|${c.since}`;
        if (c.stall && !stallShown.current.has(id)) {
          stallShown.current.add(id);
          show(`⚠ ${c.key} AI có thể treo`, { body: `chưa có tin ${c.stall.minutes} phút`, tag: `stall-${c.key}` });
        }
      }
    }

    // A card that moved into "you" since the last state. The first state only records columns, it alerts nothing.
    const before = prevColumn.current;
    if (before && granted()) {
      for (const c of state.cards) {
        if (c.column === 'you' && before.get(c.key) !== 'you') {
          show(`🙋 ${c.key} chờ bạn`, { body: [c.step, c.reason || c.title].filter(Boolean).join(' · '), tag: c.key });
        }
      }
    }
    prevColumn.current = new Map(state.cards.map((c) => [c.key, c.column]));
  }, [state]);
}

type Permission = NotificationPermission | 'unsupported';
const currentPermission = (): Permission => (supported() ? Notification.permission : 'unsupported');

// Header bell: asks for permission when clicked. The label shows the answer.
export function NotifyButton() {
  const [permission, setPermission] = useState<Permission>(currentPermission);
  const ask = async () => {
    try {
      setPermission(await Notification.requestPermission());
    } catch {
      setPermission(currentPermission());
    }
  };
  const label = permission === 'granted' ? 'Đã bật' : permission === 'denied' ? 'Bị chặn' : 'Bật thông báo';
  const unsupported = permission === 'unsupported';
  return (
    <button
      type="button"
      aria-label={label}
      disabled={unsupported}
      title={unsupported ? 'Trình duyệt không hỗ trợ thông báo' : 'Thông báo khi có agent treo hoặc thẻ chờ bạn'}
      onClick={() => void ask()}
      className={BTN_SECONDARY}
    >
      <Bell />
      <span className="hidden 2xl:inline">{label}</span>
    </button>
  );
}
