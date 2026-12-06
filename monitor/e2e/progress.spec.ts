import { expect, test } from '@playwright/test';

// ABC-103's newest run-end in prepare-fixtures.ts is a failed implement run: the card carries the reason, and the
// drawer's Tiến độ tab shows the failure with the hint.
const CARD = 'article[data-key="ABC-103"]';
const TITLE = 'Export báo cáo CSV';
const REASON = 'claude chưa đăng nhập';
const HINT = 'Đăng nhập lại CLI claude rồi chạy lại';

test('a failed run shows its reason on the card and in the Tiến độ tab', async ({ page }) => {
  await page.goto('/');
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await expect(card.getByText(REASON)).toBeVisible();

  await card.getByRole('button', { name: TITLE }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button', { name: 'Tiến độ', exact: true }).click();

  await expect(drawer.getByText('Lỗi', { exact: true })).toBeVisible();
  await expect(drawer.getByText(REASON)).toBeVisible();
  await expect(drawer.getByText(HINT)).toBeVisible();
});
