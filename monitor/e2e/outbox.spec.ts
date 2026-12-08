import { expect, test } from '@playwright/test';

// Failed queued Jira writes (mock hook: .tmp/jira-failures.json, seeded by prepare-fixtures.ts): the banner lists
// them, the card carries the danger flag, and Thử lại / Bỏ qua remove them one by one.
test('outbox failures: banner list, card flag, Thử lại and Bỏ qua', async ({ page }) => {
  await page.goto('/');
  const banner = page.getByRole('region', { name: '2 việc Jira thất bại' });
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: 'Xem' }).click();
  const worklog = banner.getByRole('listitem').filter({ hasText: 'Log 1.5h vào ABC-101' });
  await expect(worklog).toContainText('Log 1.5h vào ABC-101 thất bại: Mất mạng khi gọi Jira');
  await expect(banner).toContainText('Chuyển ABC-110 sang Done thất bại: Bị khoá quyền');

  const card = page.locator('article[data-key="ABC-101"]');
  await expect(card.getByTitle(/Log 1.5h vào ABC-101 thất bại: Mất mạng khi gọi Jira/)).toBeVisible();

  await worklog.getByRole('button', { name: 'Thử lại' }).click();
  const rest = page.getByRole('region', { name: '1 việc Jira thất bại' });
  await expect(rest).toBeVisible();
  await expect(rest).not.toContainText('Log 1.5h vào ABC-101');
  await expect(card.getByTitle(/Log 1.5h vào ABC-101/)).toHaveCount(0);

  await rest.getByRole('button', { name: 'Bỏ qua' }).click();
  await expect(page.getByRole('region', { name: /việc Jira thất bại/ })).toHaveCount(0);
  await expect(page.locator('article[data-key="ABC-110"]').getByTitle(/Chuyển ABC-110 sang Done/)).toHaveCount(0);
});
