import { expect, type Locator, type Page, test } from '@playwright/test';

// Drag & drop of cards and the days-off boxes on /, against the mock adapter. The shared fixtures
// (prepare-fixtures.ts) give ABC-101 in "Bạn đang làm" (doing), which can move to "Chờ người khác" (others).

// The days-off boxes sit in the Capacity popover of the header.
async function openCapacity(page: Page) {
  await page.getByRole('button', { name: /tuần này/ }).click();
  // The popover is placed after it mounts: wait until its first day chip is on screen before a click.
  await expect(page.getByTitle('Ngày nghỉ', { exact: true }).first()).toBeInViewport();
}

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

// Runs before the drag test on purpose: a board move of ABC-101 replaces its step (the proposals come from the step's
// phase), so the proposals are only there until the first move. The mock adapter keeps the Jira changes in memory.
test('ABC-101 proposes two sub-task changes: confirm sends both and shows each result', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('article[data-key="ABC-101"]');
  await expect(card.getByText('🔄 Đề xuất Jira: Implement → Done · Self test → In Progress')).toBeVisible();
  await card.getByRole('button', { name: 'Xem & xác nhận' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Cập nhật trạng thái sub-task · ABC-101')).toBeVisible();
  const rows = dialog.locator('label');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Implement · ABC-109: ● In Progress → Done');
  await expect(rows.nth(1)).toContainText('Self test · ABC-114: ○ To Do → In Progress');

  const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/api/transition'));
  await dialog.getByRole('button', { name: 'Ghi lên Jira' }).click();
  expect((await posted).postDataJSON()).toEqual({
    key: 'ABC-101',
    items: [
      { issue: 'ABC-109', to: 'done' },
      { issue: 'ABC-114', to: 'indeterminate' },
    ],
  });
  await expect(rows.nth(0)).toContainText('đã cập nhật');
  await expect(rows.nth(1)).toContainText('đã cập nhật');
  await expect(dialog.getByRole('status')).toHaveText('Đã cập nhật 2 sub-task');

  // The drawer's own × button is also named Đóng; this one is the dialog's text button.
  await dialog.locator('button', { hasText: 'Đóng' }).click();
  await expect(dialog).toHaveCount(0);
  // The new statuses are on the board: Self test is In Progress and nothing is left to propose.
  await expect(card.getByRole('button', { name: 'Xem & xác nhận' })).toHaveCount(0);
});

// A drag that starts inside the run-note dialog (a portal under the card) must not move the card: selecting text in
// the note by dragging is not a drag of the card.
test('a drag that starts in the run note does not move ABC-101', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('article[data-key="ABC-101"]');
  await expect(card).toBeVisible();
  // The fixture's run-end status puts ABC-101 in "Chờ bạn" (you) at start, so that is where it must stay.
  const origin = page.locator('section[data-col="you"]');
  const others = page.locator('section[data-col="others"]');
  await expect(origin.locator('article[data-key="ABC-101"]')).toBeVisible();

  await card.getByRole('button', { name: /Chạy agent/ }).click();
  await page.getByRole('menuitem').first().click();
  const note = page.getByRole('dialog');
  const textarea = note.getByRole('textbox');
  await expect(textarea).toBeVisible();

  const from = await textarea.boundingBox();
  const to = await others.boundingBox();
  if (!from || !to) throw new Error('note or column has no box');
  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 25, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + 120, { steps: 20 });
  await page.mouse.up();

  await page.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  await expect(origin.locator('article[data-key="ABC-101"]')).toBeVisible();
  await expect(others.locator('article[data-key="ABC-101"]')).toHaveCount(0);
});

// The menu move unmounts the card from one column and mounts it in another, so the browser drops focus on the old
// trigger. Choosing an item must put keyboard focus back on the moved card's trigger (report U5).
test('a menu move puts keyboard focus back on the moved card', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('article[data-key="ABC-101"]');
  await card.getByRole('button', { name: /Chạy agent/ }).focus();
  await page.keyboard.press('Enter');

  await page.getByRole('group', { name: 'Chuyển sang' }).getByRole('menuitem', { name: 'Chờ người khác' }).focus();
  await page.keyboard.press('Enter');

  const moved = page.locator('section[data-col="others"] article[data-key="ABC-101"]');
  await expect(moved).toBeVisible();
  await expect(moved.getByRole('button', { name: /Chạy agent/ })).toBeFocused();

  // Put the card back where the drag test expects it, through the same keyboard path.
  await page.keyboard.press('Enter');
  await page.getByRole('group', { name: 'Chuyển sang' }).getByRole('menuitem', { name: 'Chờ bạn' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('section[data-col="you"] article[data-key="ABC-101"]')).toBeVisible();
});

test('drag ABC-101 to another column: it stays there after a reload', async ({ page }) => {
  await page.goto('/');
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
  await page.goto('/');
  // The week is the server's current week, so the first box (Monday) is taken from the page, not hard-coded.
  await openCapacity(page);
  const monday = page.locator('input[data-act="day-off"]').first();
  await expect(monday).toBeVisible();
  const before = await monday.isChecked();

  // The box is visually hidden inside its chip: click the chip (the label), as a user does.
  // Wait for the save itself: a reload while the POST is in flight would drop it.
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/days-off') && r.ok());
  await page.getByTitle('Ngày nghỉ', { exact: true }).first().click();
  await saved;
  await expect(monday).toBeChecked({ checked: !before });

  await page.reload();
  await openCapacity(page);
  await expect(page.locator('input[data-act="day-off"]').first()).toBeChecked({ checked: !before });

  const restored = page.waitForResponse((r) => r.url().endsWith('/api/days-off') && r.ok());
  await page.getByTitle('Ngày nghỉ', { exact: true }).first().click();
  await restored;
  await expect(page.locator('input[data-act="day-off"]').first()).toBeChecked({ checked: before });
});

// ABC-105 is a To Do task with a new parent and an Analyze sub-task (ABC-117, To Do). Starting ▶ Phân tích makes Analyze
// the card's phase, so the board proposes Analyze → In Progress and the parent (Task (cha)) → In Progress; confirm writes both.
// It runs last in this file: the run needs a free WIP slot, and the drag test above has just moved ABC-101 out of "Bạn đang làm".
test('starting Phân tích on ABC-105 proposes Analyze and the parent In Progress; confirm sends both', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('article[data-key="ABC-105"]');
  await expect(card).toBeVisible();

  await card.getByRole('button', { name: /Chạy agent/ }).click();
  await page.getByRole('menuitem').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Chạy' }).click();
  await expect(card.getByText('🔄 Đề xuất Jira: Analyze → In Progress · Task (cha) → In Progress')).toBeVisible();

  await card.getByRole('button', { name: 'Xem & xác nhận' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Cập nhật trạng thái sub-task · ABC-105')).toBeVisible();
  const rows = dialog.locator('label');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Analyze · ABC-117: ○ To Do → In Progress');
  await expect(rows.nth(1)).toContainText('Task (cha) · ABC-105: ○ To Do → In Progress');

  const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/api/transition'));
  await dialog.getByRole('button', { name: 'Ghi lên Jira' }).click();
  expect((await posted).postDataJSON()).toEqual({
    key: 'ABC-105',
    items: [
      { issue: 'ABC-117', to: 'indeterminate' },
      { issue: 'ABC-105', to: 'indeterminate' },
    ],
  });
  await expect(dialog.getByRole('status')).toHaveText('Đã cập nhật 2 sub-task');
});
