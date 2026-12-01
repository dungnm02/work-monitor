import { expect, test } from '@playwright/test';

// The card drawer: a card's title opens it on Tổng quan, its tabs switch the view, and Đóng closes it.
const CARD = 'article[data-key="ABC-101"]';
const TITLE = 'Màn hình đăng nhập bằng SSO';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator(CARD)).toBeVisible();
});

test('a card title opens the drawer on Tổng quan; Giờ shows the worklog form; Đóng closes it', async ({ page }) => {
  await page.locator(CARD).getByRole('button', { name: TITLE }).click();

  const drawer = page.getByRole('dialog');
  await expect(drawer.getByRole('tab', { name: 'Tổng quan' })).toHaveAttribute('aria-selected', 'true');

  await drawer.getByRole('tab', { name: 'Giờ' }).click();
  await expect(drawer.getByRole('tab', { name: 'Giờ' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Số giờ')).toBeVisible();

  await drawer.getByRole('button', { name: 'Đóng' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
