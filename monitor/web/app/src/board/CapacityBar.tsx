import type { Capacity } from '@work-monitor/shared';

// Week capacity: committed OE against the hours left in the week, with the server's warnings. Read-only in G1.
export function CapacityBar({ cap }: { cap: Capacity }) {
  const rawHours = (5 - cap.daysOff.length) * 8;
  const fill = rawHours ? Math.min(100, (cap.committed / rawHours) * 100) : 0;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className="relative h-2 w-40 overflow-hidden rounded bg-chip" aria-hidden="true">
        <span className={`absolute inset-y-0 left-0 ${cap.warnings.length ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${fill}%` }} />
        <span className="absolute inset-y-0 left-[70%] w-px bg-text" />
      </span>
      <span>{`OE ${cap.committed}h / ${cap.hours}h · đã log ${cap.logged}h · còn ${cap.remaining}h / còn lại tuần ${cap.left}h`}</span>
      {cap.warnings.map((w) => (
        <span key={w} className="font-semibold text-danger">
          ⚠ {w}
        </span>
      ))}
    </span>
  );
}
