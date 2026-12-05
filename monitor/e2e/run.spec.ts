import { expect, test } from '@playwright/test';

// The `claude` on PATH is a fake that exits 0: a run here never reaches a real agent.
// ABC-111 is in Doing (a WIP column), so a run is accepted; it is used for the success path because a finished run moves
// its card to "Chờ bạn", and ABC-101 (the doc specs' card) must stay as it is. ABC-102 (has a worktree) sits in To Do
// while WIP is full, so the server refuses a run there: that is the error path. 🔀 Diff / 📝 Editor use ABC-102.
test.describe('run actions', () => {
  test('⋯ Chạy agent asks for a note, starts the run, and the activity panel lists it', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article[data-key="ABC-111"]');
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: /Chạy agent/ }).click();
    await page.getByRole('menuitem').first().click();
    const note = page.getByRole('dialog');
    await expect(note.getByText(/ABC-111 · /)).toBeVisible();
    await note.getByRole('textbox').fill('ghi chú e2e');
    await note.getByRole('button', { name: 'Chạy' }).click();
    await expect(note).toBeHidden();

    await page.getByRole('button', { name: /Tiến trình/ }).click();
    const panel = page.getByRole('complementary', { name: 'Tiến trình' });
    await expect(panel.getByText(/Chạy .+ · ABC-111/).first()).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
    // Wait for the fake run to finish (its card moves to "Chờ bạn"): a run still holding a WIP slot makes later specs fail.
    await expect(page.locator('section[data-col="you"] article[data-key="ABC-111"]')).toBeVisible({ timeout: 20_000 });
  });

  test('a refused run shows the server reason in the panel, and Thử lại sends it again', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article[data-key="ABC-102"]');
    await card.getByRole('button', { name: /Chạy agent/ }).click();
    await page.getByRole('menuitem').first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Chạy' }).click();

    // The header shows ⚠ until the panel is opened (the old board's unseen-error mark).
    await expect(page.getByRole('button', { name: /Tiến trình.*⚠/ })).toBeVisible();
    await page.getByRole('button', { name: /Tiến trình/ }).click();
    const panel = page.getByRole('complementary', { name: 'Tiến trình' });
    await expect(panel.getByText(/Đã đủ \d slot/)).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Thử lại' })).toHaveCount(1);
  });

  test('Huỷ in the note dialog starts nothing', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article[data-key="ABC-102"]');
    await card.getByRole('button', { name: /Chạy agent/ }).click();
    await page.getByRole('menuitem').first().click();
    const note = page.getByRole('dialog');
    await note.getByRole('button', { name: 'Huỷ' }).click();
    await expect(note).toBeHidden();

    await page.getByRole('button', { name: /Tiến trình/ }).click();
    const panel = page.getByRole('complementary', { name: 'Tiến trình' });
    await expect(panel.getByText('Chưa có tiến trình nào.')).toBeVisible();
  });

  test('📝 Editor opens the worktree and the panel records it', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article[data-key="ABC-102"]');
    await card.getByRole('button', { name: 'Bộ lọc danh sách đơn hàng' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Editor' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('button', { name: /Tiến trình/ }).click();
    const panel = page.getByRole('complementary', { name: 'Tiến trình' });
    await expect(panel.getByText('Mở editor · ABC-102')).toBeVisible();
    await expect(panel.getByText('Không mở được editor')).toHaveCount(0);
  });

  test('🔔 can be pressed without a page error', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto('/');
    await page.getByRole('button', { name: /Bật thông báo|Đã bật|Bị chặn/ }).click();
    await expect(page.getByRole('button', { name: /Đã bật|Bị chặn|Bật thông báo/ })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
