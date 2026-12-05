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
  // The tabs are buttons; the selected one carries aria-current. The overview's own Giờ button comes after the tab row.
  await expect(drawer.locator('[aria-current="page"]')).toHaveText('Tổng quan');

  await drawer.getByRole('button', { name: 'Giờ', exact: true }).first().click();
  await expect(drawer.locator('[aria-current="page"]')).toHaveText('Giờ');
  await expect(page.getByLabel('Số giờ')).toBeVisible();

  await drawer.getByRole('button', { name: 'Đóng' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
