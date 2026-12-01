import { expect, type Locator, type Page, test } from '@playwright/test';

// Drag & drop of cards and the days-off boxes on /next/, against the mock adapter. The shared fixtures
// (prepare-fixtures.cjs) give ABC-101 in "Bạn đang làm" (doing), which can move to "Chờ người khác" (others).

async function dragTo(page: Page, card: Locator, column: Locator) {
  const from = await card.boundingBox();
  const to = await column.boundingBox();
  if (!from || !to) throw new Error('card or column has no box');
  const startX = from.x + from.width / 2;
  const startY = from.y + 20; // the card's header row, away from its buttons
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 10, startY + 10, { steps: 5 }); // past the 5 px activation distance
  await page.mouse.move(to.x + to.width / 2, to.y + 120, { steps: 20 });
  await page.mouse.up();
}

test('drag ABC-101 to another column: it stays there after a reload', async ({ page }) => {
  await page.goto('/next/');
  const card = page.locator('article[data-key="ABC-101"]');
  await expect(card).toBeVisible();
  const others = page.locator('section[data-col="others"]');

  await dragTo(page, card, others);
  await expect(others.locator('article[data-key="ABC-101"]')).toBeVisible();

  await page.reload();
  await expect(page.locator('section[data-col="others"] article[data-key="ABC-101"]')).toBeVisible();
  await expect(page.locator('section[data-col="doing"] article[data-key="ABC-101"]')).toHaveCount(0);
});

test('a days-off box is saved and still ticked after a reload; it is put back afterwards', async ({ page }) => {
  await page.goto('/next/');
  // The week is the server's current week, so the first box (Monday) is taken from the page, not hard-coded.
  const monday = page.locator('input[data-act="day-off"]').first();
  await expect(monday).toBeVisible();
  const before = await monday.isChecked();

  await monday.click();
  await expect(monday).toBeChecked({ checked: !before });

  await page.reload();
  await expect(page.locator('input[data-act="day-off"]').first()).toBeChecked({ checked: !before });

  await page.locator('input[data-act="day-off"]').first().click();
  await expect(page.locator('input[data-act="day-off"]').first()).toBeChecked({ checked: before });
});
