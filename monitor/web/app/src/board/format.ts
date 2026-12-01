import type { BoardState } from '@work-monitor/shared';

// Same wording as the old board (monitor/legacy/index.html: sprintText, ago, minutesSince).

export function sprintText(sprint: BoardState['sprint']): string {
  if (!sprint) return 'Chưa có sprint';
  if (!sprint.end) return sprint.name;
  const days = Math.ceil((Date.parse(sprint.end) - Date.now()) / 86400000);
  return `${sprint.name} · ${days >= 0 ? `còn ${days} ngày` : 'đã hết hạn'}`;
}

export function ago(ts: string | null | undefined): string {
  if (!ts) return '';
  const m = Math.max(0, Math.round((Date.now() - Date.parse(ts)) / 60000));
  if (m < 60) return `${m} phút`;
  if (m < 1440) return `${Math.floor(m / 60)} giờ`;
  return `${Math.floor(m / 1440)} ngày`;
}

// Whole minutes since an ISO time: the silence warning.
export function minutesSince(ts: string | null | undefined): number {
  if (!ts) return 0;
  return Math.max(0, Math.floor((Date.now() - Date.parse(ts)) / 60000));
}

// Links from Jira or agent output are untrusted: only http(s) ever becomes an href.
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}
