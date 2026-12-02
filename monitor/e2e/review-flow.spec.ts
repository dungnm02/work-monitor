import { expect, test } from '@playwright/test';

// ABC-112 is the mock's Review Implement card (To Do): opening the run dialog is enough, nothing is started.
test.describe('review card', () => {
  test('shows only the review action, and a code review asks for the PR branch first', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article[data-key="ABC-112"]');
    await expect(card).toBeVisible();
    await expect(card.locator('span', { hasText: /^Review code$/ })).toBeVisible();

    await card.getByRole('button', { name: /Chạy agent/ }).click();
    await expect(page.getByRole('menuitem')).toHaveCount(1);
    await page.getByRole('menuitem').first().click();

    const note = page.getByRole('dialog');
    await expect(note.getByRole('textbox', { name: 'Nhánh PR' })).toBeVisible();
    await expect(note.getByRole('button', { name: 'Chạy' })).toBeDisabled();
  });
});
