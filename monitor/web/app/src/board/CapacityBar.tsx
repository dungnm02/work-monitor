import * as Popover from '@radix-ui/react-popover';
import type { Capacity } from '@work-monitor/shared';
import { DaysOff } from '../features/days-off';

// Week capacity: a ring and two lines in the header; a click opens the warnings, the full text and the days off.
// The ring turns red and a danger badge counts the warnings, so the header row stays one line.
export function CapacityBar({ cap }: { cap: Capacity }) {
  // Remaining work against the capacity left this week; OE is only shown as a reference.
  const fill = cap.left ? Math.min(100, (cap.remaining / cap.left) * 100) : cap.remaining ? 100 : 0;
  const warn = cap.warnings.length > 0;
  return (
    <Popover.Root>
      <Popover.Trigger className="relative inline-flex cursor-pointer items-center gap-2.5 rounded-2xl bg-bg px-3.5 py-2 text-left text-xs hover:brightness-95">
        <span
          className="grid h-9 w-9 flex-none place-content-center rounded-full"
          aria-hidden="true"
          style={{
            background: `conic-gradient(${warn ? 'var(--color-danger)' : 'var(--color-accent)'} 0 ${fill}%, var(--color-line) ${fill}% 100%)`,
          }}
        >
          <span className="h-[26px] w-[26px] rounded-full bg-bg" />
        </span>
        <span className="flex flex-col leading-tight">
          <span>
            <b>{`còn ${cap.remaining}h`}</b>
            {` / ${cap.left}h tuần này`}
          </span>
          <span className="text-muted">{`đã log tuần này ${cap.logged}h`}</span>
        </span>
        {warn && (
          <span
            role="img"
            aria-label={`${cap.warnings.length} cảnh báo capacity`}
            title="Cảnh báo capacity"
            className="absolute -right-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-content-center rounded-full bg-danger px-1 text-[11px] font-bold leading-none text-on-accent"
          >
            {cap.warnings.length}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={8}
          className="z-50 flex w-[min(560px,94vw)] flex-col gap-3 rounded-2xl border border-line bg-panel p-5 text-sm shadow-card"
        >
          {cap.warnings.map((w) => (
            <span key={w} className="text-xs font-semibold text-danger">
              ⚠ {w}
            </span>
          ))}
          <p className="text-xs text-muted">
            {`còn ${cap.remaining}h / còn lại tuần ${cap.left}h (capacity tuần ${cap.hours}h) · đã log tuần này ${cap.logged}h · OE gốc (không đổi) ${cap.committed}h`}
          </p>
          <DaysOff cap={cap} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
