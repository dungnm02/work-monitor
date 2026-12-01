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
});
