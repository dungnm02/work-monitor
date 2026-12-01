import { expect, test } from '@playwright/test';

// The cached task context of ABC-101 (mock adapter: monitor/mock/context.json), on /.
// The server fetches it in the background after the first sprint poll, so the docs may take a moment to appear.
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('article[data-key="ABC-101"]')).toBeVisible();
});

test('the context shows as 📄 docs, and the page the mock cannot read as ⚠', async ({ page }) => {
  const card = page.locator('article[data-key="ABC-101"]');
  await expect(card.getByRole('button', { name: '📄 Jira' })).toBeVisible({ timeout: 15000 });
  await expect(card.getByRole('button', { name: '📄 Đặc tả luồng đăng nhập' })).toBeVisible();
  await expect(card.getByRole('button', { name: '📄 Ghi chú thiết kế sub-task' })).toBeVisible();
  await expect(card.getByRole('button', { name: '⚠ Trang bị khoá' })).toHaveAttribute('title', 'Không có quyền đọc');
});

test('a context page opens in the doc dialog with its text and a mermaid diagram', async ({ page }) => {
  const card = page.locator('article[data-key="ABC-101"]');
  await card.getByRole('button', { name: '📄 Đặc tả luồng đăng nhập' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('CONTEXT_PAGE_MARKER')).toBeVisible();
  await expect(dialog.locator('svg').first()).toBeVisible({ timeout: 15000 });
});

test('↻ Tài liệu fetches again and the docs are still there afterwards', async ({ page }) => {
  const card = page.locator('article[data-key="ABC-101"]');
  const refresh = page.waitForResponse((res) => res.url().endsWith('/api/context/refresh') && res.request().method() === 'POST');
  await card.getByRole('button', { name: '↻ Tài liệu' }).click();
  expect((await refresh).ok()).toBe(true);
  // The status may flash ⏳ while the mock fetch runs; the final state is what counts.
  await expect(card.getByRole('button', { name: '📄 Jira' })).toBeVisible({ timeout: 15000 });
  await expect(card.getByRole('button', { name: '📄 Đặc tả luồng đăng nhập' })).toBeVisible();
  await expect(card.getByText('⏳ Đang lấy tài liệu')).toHaveCount(0, { timeout: 15000 });
});
