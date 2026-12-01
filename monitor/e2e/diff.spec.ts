import { expect, test } from '@playwright/test';

// 🔀 Diff of ABC-102 (runner fixture): package-lock.json is a big change and collapses; the source files open.
test.describe('🔀 Diff dialog', () => {
  test('source files open, the lockfile collapses, and the layout choice is kept across opens', async ({ page }) => {
    await page.goto('/next/');
    const card = page.locator('article[data-key="ABC-102"]');
    await card.getByRole('button', { name: '🔀 Diff' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: /Diff · ABC-102/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /src\/app\.ts/ })).toHaveAttribute('aria-expanded', 'true');
    await expect(dialog.getByRole('button', { name: /src\/filter\.ts/ })).toHaveAttribute('aria-expanded', 'true');
    await expect(dialog.getByRole('button', { name: /package-lock\.json/ })).toHaveAttribute('aria-expanded', 'false');
    // The library draws rows: the changed line of the tracked file and a line of the untracked file.
    await expect(dialog.getByText('Xin chào', { exact: false })).toBeVisible();
    await expect(dialog.getByText('active', { exact: false }).first()).toBeVisible();

    await dialog.getByRole('button', { name: '1 cột' }).click();
    await expect(dialog.getByRole('button', { name: '1 cột' })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await card.getByRole('button', { name: '🔀 Diff' }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: '1 cột' })).toHaveAttribute('aria-pressed', 'true');
  });
});
