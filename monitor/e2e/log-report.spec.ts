import { expect, type Page, test } from '@playwright/test';

// The new board (/). ABC-101 lists ✦ analysis.md (shared fixture) in its card drawer, so the doc dialog can open here.
const REPORT_COPIED = 'Đã copy vào clipboard';
const DOC_TITLE = 'analysis.md · ABC-101 (chỉ đọc)';

async function openReport(page: Page) {
  await page.getByRole('button', { name: /Báo cáo/ }).click();
}

async function openDoc(page: Page) {
  await page.locator('article[data-key="ABC-101"]').getByRole('button', { name: 'Màn hình đăng nhập bằng SSO' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /analysis\.md/ })
    .click();
  await expect(page.getByRole('heading', { name: DOC_TITLE })).toBeVisible();
}

test.beforeEach(async ({ context, page }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await expect(page.locator('article[data-key="ABC-101"]')).toBeVisible();
});

test('report, Esc at once, report again: the text and the copy title show (x10)', async ({ page }) => {
  for (let i = 0; i < 10; i += 1) {
    await openReport(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await openReport(page);
    await expect(page.locator('pre')).toContainText('Báo cáo estimate');
    await expect(page.getByText(REPORT_COPIED)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
});

test('report closed during a slow clipboard, then reopened: the new copy result is the one shown (x5)', async ({ page }) => {
  // Each writeText takes 1 s: the first copy is still pending when the dialog closes.
  await page.addInitScript(() => {
    const clipboard = navigator.clipboard;
    const original = clipboard.writeText.bind(clipboard);
    clipboard.writeText = (text: string) =>
      new Promise<void>((resolve, reject) => setTimeout(() => original(text).then(resolve, reject), 1000));
  });
  await page.reload();
  await expect(page.locator('article[data-key="ABC-101"]')).toBeVisible();

  for (let i = 0; i < 5; i += 1) {
    await openReport(page);
    await expect(page.locator('pre')).toContainText('Báo cáo estimate');
    await page.keyboard.press('Escape');
    await openReport(page);
    await expect(page.getByText(REPORT_COPIED)).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');
  }
});

test('doc, Esc at once, then report: the report shows and the doc is gone (x10)', async ({ page }) => {
  for (let i = 0; i < 10; i += 1) {
    await openDoc(page);
    await page.keyboard.press('Escape');
    await openReport(page);

    await expect(page.locator('pre')).toContainText('Báo cáo estimate');
    await expect(page.getByText(REPORT_COPIED)).toBeVisible();
    await expect(page.getByRole('heading', { name: DOC_TITLE })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
});

test('report, then doc while the clipboard is slow: the doc stays and the late copy changes nothing (x5)', async ({ page }) => {
  await page.addInitScript(() => {
    const clipboard = navigator.clipboard;
    const original = clipboard.writeText.bind(clipboard);
    clipboard.writeText = (text: string) =>
      new Promise<void>((resolve, reject) => setTimeout(() => original(text).then(resolve, reject), 1000));
  });
  await page.reload();
  await expect(page.locator('article[data-key="ABC-101"]')).toBeVisible();

  for (let i = 0; i < 5; i += 1) {
    await openReport(page);
    await expect(page.locator('pre')).toContainText('Báo cáo estimate');
    await page.keyboard.press('Escape');
    await openDoc(page);

    // Wait past the slow copy: its result must not reach the doc dialog.
    await page.waitForTimeout(1200);
    await expect(page.getByRole('heading', { name: DOC_TITLE })).toBeVisible();
    await expect(page.getByText(REPORT_COPIED)).toHaveCount(0);
    await expect(page.locator('pre', { hasText: 'Báo cáo estimate' })).toHaveCount(0);
    await page.keyboard.press('Escape');
  }
});
