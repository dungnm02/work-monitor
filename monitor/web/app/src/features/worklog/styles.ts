import { TINT_DANGER } from '../../app/ui';

// Look shared by the worklog dialogs. The field's border, radius and padding come from the global input style (index.css).
// The error tint is the shared TINT_DANGER; the others are the Soft tokens.
export const FIELD = 'text-sm text-text';
export const TINT_OK = 'bg-done text-done-ink';
export const TINT_ERR = TINT_DANGER;
export const TINT_WARN = 'bg-you text-you-line';
