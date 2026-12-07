import { expect, type Page, test } from '@playwright/test';

// The ✦ doc buttons of ABC-101 in its card drawer (its docs come from fixtures/agent-work/ABC-101 via global-setup).
// The board card shows only 3 doc chips, so the drawer's overview lists them all.
async function openDoc(page: Page, file: string) {
  await page.locator('article[data-key="ABC-101"]').getByRole('button', { name: 'Màn hình đăng nhập bằng SSO' }).click();
  await page.getByRole('dialog').getByTitle(file, { exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(file);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('article[data-key="ABC-101"]')).toBeVisible();
});

test('a 200 KB doc shows its content in the dialog', async ({ page }) => {
  await openDoc(page, 'review-findings.md');
  await expect(page.getByRole('dialog').getByText('REVIEW_FINDINGS_MARKER')).toBeVisible();
});

test('doc, close, another doc, fast: always the right doc', async ({ page }) => {
  for (let i = 0; i < 10; i++) {
    await openDoc(page, 'review-findings.md');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await openDoc(page, 'implement-report.md');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('IMPLEMENT_REPORT_MARKER')).toBeVisible();
    await expect(dialog.getByText('REVIEW_FINDINGS_MARKER')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});

test('a doc with a mermaid block draws an SVG diagram', async ({ page }) => {
  await openDoc(page, 'analysis.md');
  await expect(page.getByRole('dialog').locator('svg').first()).toBeVisible({ timeout: 15000 });
});

test('a readable doc shows the four alerts, a reading chip, highlighted code and closed details', async ({ page }) => {
  await openDoc(page, 'readable.md');
  const dialog = page.getByRole('dialog');

  await expect(dialog.getByRole('note', { name: 'Cần bạn quyết' })).toBeVisible();
  await expect(dialog.getByRole('note', { name: 'Rủi ro' })).toBeVisible();
  await expect(dialog.getByRole('note', { name: 'Giả định' })).toBeVisible();
  await expect(dialog.getByRole('note', { name: 'Đã xong' })).toBeVisible();
  await expect(dialog.getByText(/đọc ~\d+ phút/)).toBeVisible();
  await expect(dialog.locator('.hljs-keyword').first()).toHaveText('const');

  await expect(dialog.getByText('NỘI_DUNG_CHI_TIET_MOT')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Xem chi tiết (2 mục)' }).click();
  await expect(dialog.getByText('NỘI_DUNG_CHI_TIET_MOT')).toBeVisible();
  await expect(dialog.getByText('NỘI_DUNG_CHI_TIET_HAI')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Ẩn chi tiết' })).toHaveAttribute('aria-expanded', 'true');
});

test('a doc opens wide with a table of contents, and stays wide after reload', async ({ page }) => {
  await openDoc(page, 'review-findings.md');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Mở rộng' }).click();
  await expect(dialog.getByRole('navigation', { name: 'Mục lục' })).toBeVisible();

  await page.reload();
  await expect(page.locator('article[data-key="ABC-101"]')).toBeVisible();
  await openDoc(page, 'review-findings.md');
  await expect(page.getByRole('dialog').getByRole('navigation', { name: 'Mục lục' })).toBeVisible();
});
