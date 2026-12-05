import assert from 'node:assert/strict';
import test from 'node:test';
import { SERVER_SRC } from '../src/version.ts';

test('server runs from TypeScript source', () => {
  assert.equal(SERVER_SRC, 'ts');
});
