import { PILL } from '../../app/ui';
import { type CoverState, LABEL_TEXT, type TourHunk, type TourLabel } from './tour';

const LABEL_TINT: Record<TourLabel, string> = {
  red: 'bg-danger-soft text-danger',
  yellow: 'bg-you text-you-line',
  green: 'bg-done text-done-ink',
};
const TOGGLE =
  'min-h-8 rounded-lg bg-chip px-2.5 text-xs font-semibold text-text hover:bg-line aria-pressed:bg-danger-soft aria-pressed:text-danger';
const COVER_BUTTONS: { state: CoverState; text: string }[] = [
  { state: 'human', text: 'Đã review' },
  { state: 'accepted', text: 'Chấp nhận không đọc' },
];
const COVER_TEXT: Record<CoverState | 'none', string> = { human: 'Đã đọc', accepted: 'Đã chấp nhận', none: 'Chưa phủ' };

function lineTint(line: string): string {
  if (line.startsWith('+')) return 'bg-done text-done-ink';
  if (line.startsWith('-')) return 'bg-danger-soft text-danger';
  return 'text-muted';
}

interface HunkRowProps {
  hunk: TourHunk;
  raised: boolean;
  // The hunk's diff lines, or null when the diff does not show this hunk.
  lines: string[] | null;
  coverage: CoverState | null;
  // The last verify run passed, so the 🟢 hunks are checked by the machine.
  verifyOk: boolean;
  disabled: boolean;
  onRaise: (value: boolean) => void;
  onCover: (state: CoverState | null) => void;
}

// One hunk of a group. A 🟢 hunk starts collapsed and can be raised to 🔴; a raised hunk reads as 🔴.
export function HunkRow({ hunk, raised, lines, coverage, verifyOk, disabled, onRaise, onCover }: HunkRowProps) {
  const label: TourLabel = raised ? 'red' : hunk.label;
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${PILL} ${LABEL_TINT[label]}`}>{`${LABEL_TEXT[label]}${raised ? ' (đã nâng)' : ''}`}</span>
        <code className="min-w-0 break-all text-xs text-muted">{`${hunk.file}:${hunk.newStart}`}</code>
        {label === 'green' && verifyOk && <span className="text-xs font-semibold text-done-ink">🟢 verify pass</span>}
        <span className="text-xs text-muted">{COVER_TEXT[coverage ?? 'none']}</span>
        {hunk.label === 'green' && (
          <button type="button" aria-pressed={raised} disabled={disabled} onClick={() => onRaise(!raised)} className={TOGGLE}>
            Nâng lên 🔴
          </button>
        )}
        {COVER_BUTTONS.map(({ state, text }) => (
          <button
            key={state}
            type="button"
            aria-pressed={coverage === state}
            disabled={disabled}
            onClick={() => onCover(coverage === state ? null : state)}
            className={TOGGLE}
          >
            {text}
          </button>
        ))}
      </div>
      <details open={label !== 'green'}>
        <summary className="cursor-pointer text-sm text-muted">Lý do và diff</summary>
        <p className="mt-2 text-sm">{hunk.reason}</p>
        {lines && (
          <pre className="mt-2 overflow-auto rounded-xl bg-bg p-3 text-xs">
            {lines.map((line, i) => (
              // The diff lines never reorder, so the index is a stable key.
              // biome-ignore lint/suspicious/noArrayIndexKey: static list of diff lines
              <span key={i} className={`block whitespace-pre ${lineTint(line)}`}>
                {line || ' '}
              </span>
            ))}
          </pre>
        )}
      </details>
    </div>
  );
}
