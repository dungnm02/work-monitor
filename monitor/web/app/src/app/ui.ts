// Shared class strings of the "Soft" look. Buttons are at least 36 px high (min-h-9).
const BTN =
  'inline-flex min-h-9 items-center justify-center gap-2 rounded-xl px-3.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50';

export const BTN_PRIMARY = `${BTN} bg-accent text-on-accent hover:brightness-110`;
export const BTN_SECONDARY = `${BTN} bg-chip text-text hover:brightness-95`;
export const BTN_GHOST = `${BTN} bg-transparent text-muted hover:bg-chip`;
export const PILL = 'inline-flex items-center gap-1 rounded-lg px-2.5 py-0.5 text-xs font-semibold';
