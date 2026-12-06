import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

// ABC-112 is the mock's Review Implement card (To Do): opening the run dialog is enough, nothing is started.
test.describe('review card', () => {
  test('shows only the review action, and a code review shows its PR instead of a branch', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article[data-key="ABC-112"]');
    await expect(card).toBeVisible();
    await expect(card.locator('span', { hasText: /^Review code$/ })).toBeVisible();

    await card.getByRole('button', { name: /Chạy agent/ }).click();
    // One agent action, the Đang chờ group, then the Chuyển sang group with the four other columns.
    await expect(page.getByRole('group', { name: 'Chuyển sang' }).getByRole('menuitem')).toHaveCount(4);
    await expect(page.getByRole('menuitem')).toHaveCount(6);
    await page.getByRole('menuitem').first().click();

    const note = page.getByRole('dialog');
    await expect(note.getByText('PR #95 · Dark mode')).toBeVisible();
    await expect(note.getByText(/feature\/ABC-095-dark-mode/)).toBeVisible();
    await expect(note.getByRole('textbox', { name: 'Nhánh PR' })).toHaveCount(0);
    await expect(note.getByRole('button', { name: 'Chạy' })).toBeEnabled();
  });

  // A review card whose description misses its PR: the run button is disabled with the reason visible, and the
  // drawer lists the field with a link to the sub-task on Jira (docs/13 §3).
  test('a code review missing its PR cannot run and lists the field in the drawer', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article[data-key="ABC-118"]');
    await expect(card).toBeVisible();
    await expect(card.getByText('⛔ Thiếu: 1 mục')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Review', exact: true })).toBeDisabled();
    await expect(card.getByText('⛔ Thiếu PR (link pull request) — điền vào ABC-118 trên Jira')).toBeVisible();

    // A warn-only chip on the task card: the design is not written yet.
    await expect(page.locator('article[data-key="ABC-102"]').getByText('⚠ Thiếu: 1 mục')).toBeVisible();

    await card.getByRole('button', { name: /Review Code — ABC-096/ }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByRole('heading', { name: 'Thiếu trong description' })).toBeVisible();
    await expect(drawer.getByText('Thiếu PR (link pull request)', { exact: true })).toBeVisible();
    const link = drawer.getByRole('link', { name: 'Mở trên Jira' });
    await expect(link).toHaveAttribute('href', 'https://example.atlassian.net/browse/ABC-118');
    await expect(link).toHaveAttribute('target', '_blank');
    expect((await link.getAttribute('rel')) ?? '').toContain('noopener');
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
