import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BoardStateSchema } from './state';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, '../fixtures/state-mock.json'), 'utf8')) as Record<string, unknown>;

function cloneFixture(): { cards: Record<string, unknown>[] } & Record<string, unknown> {
  return JSON.parse(JSON.stringify(fixture));
}

describe('BoardStateSchema', () => {
  it('parses the real /api/state output captured from the mock adapter', () => {
    const result = BoardStateSchema.safeParse(fixture);
    expect(result.success).toBe(true);
  });

  it('keeps an unknown extra field on a card instead of failing (schema drift)', () => {
    const state = cloneFixture();
    state.cards[0] = { ...state.cards[0], newServerField: { a: 1 } };
    const result = BoardStateSchema.safeParse(state);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.cards[0]).toHaveProperty('newServerField', { a: 1 });
  });

  it('accepts a card with only its required fields (optional fields may be missing)', () => {
    const state = cloneFixture();
    state.cards = [{ key: 'ABC-200', title: 'Chỉ có trường bắt buộc', column: 'todo', phases: [], docs: [] }];
    const result = BoardStateSchema.safeParse(state);
    expect(result.success).toBe(true);
  });

  it('rejects a card whose key has the wrong type', () => {
    const state = cloneFixture();
    state.cards[0] = { ...state.cards[0], key: 123 };
    expect(BoardStateSchema.safeParse(state).success).toBe(false);
  });

  it('accepts context docs (with an error or an href) and the card context status', () => {
    const state = cloneFixture();
    state.jira = { ...(state.jira as object), context: true };
    state.cards[0] = {
      ...state.cards[0],
      docs: [
        { label: 'Jira', file: 'context/jira.md', href: null, source: 'context' },
        { label: 'Khoá', file: 'context/khoa.md', href: 'https://x/wiki/2', source: 'context', error: 'Không có quyền đọc' },
      ],
      context: { status: 'error', error: 'boom', fetchedAt: '2026-12-01T01:00:00.000Z' },
    };
    expect(BoardStateSchema.safeParse(state).success).toBe(true);
  });

  it('keeps the stale reason of an agent doc (docs/09 §2.7)', () => {
    const state = cloneFixture();
    state.cards[0] = { ...state.cards[0], docs: [{ label: 'design.md', file: 'design.md', stale: 'dựa trên analysis.md cũ' }] };
    const result = BoardStateSchema.safeParse(state);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.cards[0].docs[0]).toHaveProperty('stale', 'dựa trên analysis.md cũ');
  });

  it('rejects an unknown doc source, card context status, or a non-boolean jira.context', () => {
    const doc = cloneFixture();
    doc.cards[0] = { ...doc.cards[0], docs: [{ label: 'x', file: 'context/x.md', source: 'other' }] };
    expect(BoardStateSchema.safeParse(doc).success).toBe(false);
    const status = cloneFixture();
    status.cards[0] = { ...status.cards[0], context: { status: 'weird' } };
    expect(BoardStateSchema.safeParse(status).success).toBe(false);
    const jira = cloneFixture();
    jira.jira = { ...(jira.jira as object), context: 'yes' };
    expect(BoardStateSchema.safeParse(jira).success).toBe(false);
  });

  it('accepts the parent task statusCategory (new, indeterminate, done), not any other value', () => {
    const state = cloneFixture();
    state.cards[0] = { ...state.cards[0], statusCategory: 'indeterminate' };
    expect(BoardStateSchema.safeParse(state).success).toBe(true);
    state.cards[0] = { ...state.cards[0], statusCategory: 'In Progress' };
    expect(BoardStateSchema.safeParse(state).success).toBe(false);
  });
});
