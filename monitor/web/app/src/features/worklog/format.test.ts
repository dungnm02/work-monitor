import { describe, expect, it } from 'vitest';
import { fmtH, shouldPrompt, stepEnded, targetText } from './format';

describe('fmtH', () => {
  it('shows a dash for no value and trims to two decimals', () => {
    expect(fmtH(null)).toBe('—');
    expect(fmtH(undefined)).toBe('—');
    expect(fmtH(1.5)).toBe('1.5h');
    expect(fmtH(2)).toBe('2h');
    expect(fmtH(1.333)).toBe('1.33h');
  });
});

describe('targetText', () => {
  it('marks phases with their status and leaves the parent card unmarked', () => {
    expect(targetText({ key: 'ABC-101', label: 'Task (cha)', statusCategory: 'new' }, 'ABC-101')).toBe('Task (cha) · ABC-101');
    expect(targetText({ key: 'ABC-109', label: 'Implement', statusCategory: 'indeterminate' }, 'ABC-101')).toBe('● Implement · ABC-109');
    expect(targetText({ key: 'ABC-108', label: 'Design', statusCategory: 'done' }, 'ABC-101')).toBe('✓ Design · ABC-108');
  });
});

describe('stepEnded (old board rule)', () => {
  const card = (column: string, extra: Record<string, unknown> = {}) => ({
    key: 'A-1',
    since: 'T',
    column,
    urgent: false,
    reason: null,
    ...extra,
  });

  it('is null without a previous column', () => {
    expect(stepEnded(undefined, card('you'))).toBeNull();
  });

  it('fires when an AI step hands over to you or leaves a waiting card, but not for quota stops or urgent cards', () => {
    expect(stepEnded('ai', card('you'))).toBe('A-1|T');
    expect(stepEnded('ai', card('doing', { waiting: { reason: 'Chờ review', since: 'T' } }))).toBe('A-1|T');
    expect(stepEnded('ai', card('you', { reason: 'Hết quota harness — x' }))).toBeNull();
    expect(stepEnded('ai', card('you', { urgent: true }))).toBeNull();
  });

  it('fires when a card reaches done from anywhere but done', () => {
    expect(stepEnded('doing', card('done'))).toBe('A-1|T');
    expect(stepEnded('done', card('done'))).toBeNull();
  });
});

describe('shouldPrompt (old board rule)', () => {
  it('prompts from 0.25 h, and again only after 0.25 h more than the dismissed draft', () => {
    expect(shouldPrompt(0.2, undefined)).toBe(false);
    expect(shouldPrompt(0.25, undefined)).toBe(true);
    expect(shouldPrompt(1.1, 1)).toBe(false);
    expect(shouldPrompt(1.25, 1)).toBe(true);
  });
});
