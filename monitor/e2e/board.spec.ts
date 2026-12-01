import { expect, test } from '@playwright/test';

test('old board renders the mock sprint', async ({ page }) => {
  await page.goto('/legacy');
  await expect(page.getByText('Sprint 48 (mock)')).toBeVisible();
  await expect(page.getByText('ABC-101').first()).toBeVisible();
});
