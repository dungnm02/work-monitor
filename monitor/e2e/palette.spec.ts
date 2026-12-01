import { expect, test } from '@playwright/test';

// Ctrl+K (Cmd+K on mac) opens the command palette over the board. The mock adapter's ABC-101 is on the board.
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('article[data-key="ABC-101"]')).toBeVisible();
});

test('Ctrl+K opens the palette, a typed card key shows it, Enter on Log giờ opens the worklog dialog', async ({ page }) => {
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Tìm lệnh' });
  await expect(search).toBeFocused();

  await search.fill('ABC-101');
  await expect(page.getByRole('option', { name: /ABC-101/ }).first()).toBeVisible();

  await search.fill('log giờ ABC-101');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Tìm lệnh' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '⏱ Log giờ · ABC-101' })).toBeVisible();
});
