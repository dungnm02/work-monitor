import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

// ABC-112 is the review card whose review work dir prepare-fixtures.ts fills with diff.patch, tour.json and
// suggested-comments.json (docs/13 §5.1b, §5.4 A).
const REVIEW_WORK = path.join(__dirname, '.tmp', 'runner', 'repo-worktrees', 'review-ABC-112', '.agent-work', 'ABC-112');
// Files the reader's clicks write in that dir: removed after the run so a rerun starts clean.
const STATE_FILES = ['tour-state.json', 'blind.json', 'wrong-findings.json', 'compare.json'];

test.afterAll(() => {
  for (const name of STATE_FILES) fs.rmSync(path.join(REVIEW_WORK, name), { force: true });
});

async function openReviewDrawer(page: import('@playwright/test').Page) {
  await page.goto('/');
  const card = page.locator('article[data-key="ABC-112"]');
  await card.getByRole('button', { name: /Review Implement/ }).click();
  return page.getByRole('dialog');
}

test('the review drawer lists Tour and Comment after Diff', async ({ page }) => {
  const drawer = await openReviewDrawer(page);
  const tabs = await drawer.getByRole('button', { name: /^(Diff|Tour|Comment)$/ }).allTextContents();
  expect(tabs).toEqual(['Diff', 'Tour', 'Comment']);
});

test('Tour: groups in order, Đã hiểu survives a reload, Nâng lên 🔴 toggles a green hunk', async ({ page }) => {
  let drawer = await openReviewDrawer(page);
  await drawer.getByRole('button', { name: 'Tour', exact: true }).click();

  await expect(drawer.getByRole('heading', { name: '1. Đổi theme' })).toBeVisible();
  await expect(drawer.getByRole('heading', { name: '2. Lọc việc chưa xong' })).toBeVisible();
  await expect(drawer.getByText('🔴 Tự đọc', { exact: true })).toBeVisible();
  await expect(drawer.getByText('🟢 Lặt vặt', { exact: true })).toBeVisible();
  await expect(drawer.getByText('Đã hiểu 0/2 nhóm')).toBeVisible();

  // The box is controlled: it ticks once the server has answered, so wait for that instead of checking it at once.
  const understood = drawer.getByRole('checkbox', { name: 'Đã hiểu' }).nth(0);
  await understood.click();
  await expect(understood).toBeChecked();
  await expect(drawer.getByText('Đã hiểu 1/2 nhóm')).toBeVisible();

  // The mark is saved on the server: a reload and a new open of the drawer show it again.
  await page.reload();
  drawer = await openReviewDrawer(page);
  await drawer.getByRole('button', { name: 'Tour', exact: true }).click();
  await expect(drawer.getByText('Đã hiểu 1/2 nhóm')).toBeVisible();
  await expect(drawer.getByRole('checkbox', { name: 'Đã hiểu' }).nth(0)).toBeChecked();

  const raise = drawer.getByRole('button', { name: 'Nâng lên 🔴' });
  await expect(raise).toHaveAttribute('aria-pressed', 'false');
  await raise.click();
  await expect(raise).toHaveAttribute('aria-pressed', 'true');
  await raise.click();
  await expect(raise).toHaveAttribute('aria-pressed', 'false');
});

test('Comment: Review mù hides the findings until Mở kết quả AI; a row unticks and marks Sai with a reason', async ({ page }) => {
  const drawer = await openReviewDrawer(page);
  await drawer.getByRole('button', { name: 'Comment', exact: true }).click();

  await expect(drawer.getByRole('heading', { name: 'Review mù' })).toBeVisible();
  await expect(drawer.getByText('AI đã có 2 finding, đang ẩn')).toBeVisible();
  await expect(drawer.getByText('src/app.ts:1')).toHaveCount(0);

  await drawer.getByRole('button', { name: 'Mở kết quả AI' }).click();
  await expect(drawer.getByRole('heading', { name: 'Review mù' })).toHaveCount(0);
  await expect(drawer.getByText('src/app.ts:1')).toBeVisible();
  await expect(drawer.getByText('src/filter.ts:1')).toBeVisible();
  // The fixture has no reviewed head yet, so the comparison with the PR's comments cannot run (deterministic).
  await expect(drawer.getByText('Chưa so sánh được với comment trên PR: Chưa có lượt review nào hoàn tất')).toBeVisible();

  await drawer.getByRole('checkbox', { name: 'Gửi' }).nth(1).click();
  await expect(drawer.getByRole('button', { name: 'Gửi lên PR (1 comment)' })).toBeVisible();

  await drawer.getByRole('button', { name: 'Đánh dấu sai: src/app.ts:1' }).click();
  await drawer.getByRole('textbox', { name: 'Lý do sai: src/app.ts:1' }).fill('Đã sửa ở commit khác');
  await drawer.getByRole('button', { name: 'Lưu lý do' }).click();
  await expect(drawer.getByText('Sai: Đã sửa ở commit khác')).toBeVisible();
});
