import type { Card, Phase } from '@work-monitor/shared';
import { safeHttpUrl } from './format';

const ICON = { done: '✓', doing: '●', new: '○' } as const;

// Sub-task phase strip (Analyze → Self test). The current phase is highlighted.
export function PhaseStrip({ card }: { card: Card }) {
  if (!card.phases.length) return null;
  return (
    <div className="my-1 flex flex-wrap gap-1">
      {card.phases.map((p) => (
        <PhaseChip key={p.id} phase={p} current={p.id === card.phase} />
      ))}
    </div>
  );
}

function PhaseChip({ phase, current }: { phase: Phase; current: boolean }) {
  const state = phase.statusCategory === 'done' ? 'done' : phase.statusCategory === 'indeterminate' ? 'doing' : 'new';
  const className = [
    'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-px text-[11px] font-medium',
    current ? 'border-accent font-bold text-accent ring-1 ring-accent' : 'border-line text-muted',
    state === 'done' ? 'text-ok' : state === 'doing' ? 'text-text' : '',
  ].join(' ');
  const title = `${phase.key} · ${phase.title ?? ''}`;
  const inner = (
    <>
      <span aria-hidden="true">{ICON[state]}</span>
      {phase.label}
    </>
  );
  const href = safeHttpUrl(phase.url);
  const aria = current ? { 'aria-current': 'step' as const } : {};
  return href ? (
    <a className={className} href={href} target="_blank" rel="noopener noreferrer" title={title} {...aria}>
      {inner}
    </a>
  ) : (
    <span className={className} title={title} {...aria}>
      {inner}
    </span>
  );
}
