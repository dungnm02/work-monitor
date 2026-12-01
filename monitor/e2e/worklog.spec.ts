import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// The new board (/) with the mock adapter. ABC-101's current phase is Self test (ABC-114) or Implement (ABC-109):
// the default target follows the phase, and the transition spec moves ABC-101 between phases, so the target is read
// from the dialog instead of being fixed here.
const DIALOG_TITLE = '⏱ Log giờ · ABC-101';

async function openWorklog(page: Page): Promise<string> {
  await page.locator('article[data-key="ABC-101"]').getByRole('button', { name: 'Giờ' }).click();
  await expect(page.getByRole('heading', { name: DIALOG_TITLE })).toBeVisible();
  const target = await page.getByLabel('Log vào').inputValue();
  expect(target).toMatch(/^ABC-1(09|14)$/);
  return target;
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('article[data-key="ABC-101"]')).toBeVisible();
});

// The server appends each worklog to the e2e events file (WORK_MONITOR_EVENTS in playwright.config.ts).
function worklogEvents(): Array<Record<string, unknown>> {
  const text = fs.readFileSync(path.join(__dirname, '.tmp', 'events.jsonl'), 'utf8');
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((ev) => ev.event === 'worklog');
}

test('log 1.5 h on ABC-101: success toast, and the worklog event is recorded', async ({ page }) => {
  const target = await openWorklog(page);
  await page.getByLabel('Số giờ').fill('1.5');
  await page.getByRole('dialog').getByRole('button', { name: 'Ghi lên Jira' }).click();

  await expect(page.getByRole('heading', { name: DIALOG_TITLE })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: `Đã log 1.5h cho ${target} (ABC-101)` })).toBeVisible();
  // The card's time badge comes from Jira figures, which the mock adapter does not change; the event is what the board records.
  await expect.poll(() => worklogEvents().some((ev) => ev.task === 'ABC-101' && ev.issue === target && ev.minutes === 90)).toBe(true);
});

test('double click on Log sends one request to Jira', async ({ page }) => {
  let posts = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/worklog')) posts += 1;
  });

  await openWorklog(page);
  await page.getByLabel('Số giờ').fill('0.5');
  const log = page.getByRole('dialog').getByRole('button', { name: 'Ghi lên Jira' });
  await log.dblclick();

  await expect(page.getByRole('status').filter({ hasText: 'Đã log 0.5h' })).toBeVisible();
  expect(posts).toBe(1);
});

test('more than 1.5 × OE of the target shows the warning before Log', async ({ page }) => {
  await openWorklog(page);
  await page.getByLabel('Số giờ').fill('12');
  await expect(page.getByText('⚠ Vượt 1.5× OE')).toBeVisible();
  await page.getByRole('button', { name: 'Huỷ' }).click();
  await expect(page.getByRole('heading', { name: DIALOG_TITLE })).toHaveCount(0);
});
