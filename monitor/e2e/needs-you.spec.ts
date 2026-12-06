import { expect, test } from '@playwright/test';

// The "Cần bạn" tray beside the board, on the mock fixtures: it lists what needs the human, and an item's action
// opens the matching dialog. Each item is one reason on one card, so the first action button decides the dialog.
test('Cần bạn lists what needs you, and an action opens its dialog', async ({ page }) => {
  await page.goto('/');
  const tray = page.getByRole('complementary', { name: 'Cần bạn' });
  await expect(tray).toBeVisible();
  const action = tray.getByRole('button', { name: /^(Xem tiến độ|Xem diff|Xem & xác nhận|Log giờ|Mở thẻ) · / }).first();
  await expect(action).toBeVisible();
  await action.click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
