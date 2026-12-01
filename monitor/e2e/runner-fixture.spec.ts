import { expect, test } from '@playwright/test';

// Guards the shared runner fixture (global-setup.ts) that G3 specs build on.
test('runner fixture: runner enabled, ABC-102 has a worktree diff with the lockfile', async ({ request }) => {
  const state = await (await request.get('/api/state')).json();
  expect(state.runner.enabled).toBe(true);
  expect(state.cards.find((c: { key: string }) => c.key === 'ABC-102').worktree).toBe(true);
  const diff = await (await request.get('/api/diff?key=ABC-102')).text();
  expect(diff).toContain('diff --git a/package-lock.json b/package-lock.json');
  expect(diff).toContain('src/filter.ts');
});
