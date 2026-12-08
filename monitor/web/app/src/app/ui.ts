// Shared class strings of the "Soft" look. Buttons are at least 36 px high (min-h-9).
const BTN =
  'inline-flex min-h-9 items-center justify-center gap-2 rounded-xl px-3.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50';

export const BTN_PRIMARY = `${BTN} bg-accent text-on-accent hover:brightness-110`;
export const BTN_SECONDARY = `${BTN} bg-chip text-text hover:brightness-95`;
export const BTN_GHOST = `${BTN} bg-transparent text-muted hover:bg-chip`;
// Error tint of a red notice or chip; the dark variant keeps the text readable on a dark panel.
export const TINT_DANGER = 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]';
export const PILL = 'inline-flex items-center gap-1 rounded-lg px-2.5 py-0.5 text-xs font-semibold';
// Chips on cards and status rows: 24 px high, so doc chips, phase chips and badges line up.
export const CHIP = 'inline-flex h-6 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold';
// Compact buttons of the card action row (32 px). Important modifiers: BTN's min-h-9 / px-3.5 / text-sm would win on CSS order.
export const CARD_BTN = '!min-h-8 !px-2.5 !text-xs';
export const CARD_GHOST = `${BTN_GHOST} !min-h-8 !px-2 !text-xs`;
// Backdrop of every dialog and drawer. The z-index stays at the call site: nested dialogs sit above their parent.
export const OVERLAY = 'fixed inset-0 bg-[#2b2620]/30 dark:bg-black/50';
// Header of a centred dialog: it stays at the top of the scroller while the body scrolls. The dialog root has p-5, hence the -m-5.
export const DIALOG_HEAD = 'sticky top-0 z-10 -mx-5 -mt-5 flex items-center gap-3 bg-panel px-5 pb-2 pt-5';
