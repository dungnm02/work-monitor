import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

// ABC-112 is the mock's Review Implement card (To Do): opening the run dialog is enough, nothing is started.
test.describe('review card', () => {
  test('shows only the review action, and a code review asks for the PR branch first', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article[data-key="ABC-112"]');
    await expect(card).toBeVisible();
    await expect(card.locator('span', { hasText: /^Review code$/ })).toBeVisible();

    await card.getByRole('button', { name: /Chạy agent/ }).click();
    // One agent action, then the Chuyển sang group with the five other columns.
    await expect(page.getByRole('group', { name: 'Chuyển sang' }).getByRole('menuitem')).toHaveCount(5);
    await expect(page.getByRole('menuitem')).toHaveCount(6);
    await page.getByRole('menuitem').first().click();

    const note = page.getByRole('dialog');
    await expect(note.getByRole('textbox', { name: 'Nhánh PR' })).toBeVisible();
    await expect(note.getByRole('button', { name: 'Chạy' })).toBeDisabled();
  });

  // A peer review writes .agent-work/<KEY>/diff.patch under RUNNER_REPO instead of making a worktree.
  test('a peer-review patch opens from the drawer Diff tab', async ({ page }) => {
    const dir = path.join(__dirname, '.tmp', 'runner', 'repo', '.agent-work', 'ABC-112');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'diff.patch'),
      "diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-export const theme = 'light';\n+export const theme = 'dark';\n",
    );

    await page.goto('/');
    const card = page.locator('article[data-key="ABC-112"]');
    await card.getByRole('button', { name: /Review Implement/ }).click();

    const drawer = page.getByRole('dialog');
    await drawer.getByRole('button', { name: 'Diff', exact: true }).first().click();
    await expect(drawer.getByRole('heading', { name: /Diff · ABC-112/ })).toBeVisible();
    await expect(drawer.getByText("theme = 'dark'", { exact: false })).toBeVisible();
  });
});
