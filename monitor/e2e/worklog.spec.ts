import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// The new board (/next/) with the mock adapter. ABC-101 is in `doing`, its current phase is Implement (ABC-109).
const DIALOG_TITLE = '⏱ Log giờ · ABC-101';

async function openWorklog(page: Page) {
  await page.locator('article[data-key="ABC-101"]').getByRole('button', { name: '⏱ Giờ' }).click();
  await expect(page.getByRole('heading', { name: DIALOG_TITLE })).toBeVisible();
  await expect(page.getByLabel('Log vào')).toHaveValue('ABC-109');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/next/');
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
  await openWorklog(page);
  await page.getByLabel('Số giờ').fill('1.5');
  await page.getByRole('dialog').getByRole('button', { name: 'Log' }).click();

  await expect(page.getByRole('heading', { name: DIALOG_TITLE })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Đã log 1.5h cho ABC-109 (ABC-101)' })).toBeVisible();
  // The card's time badge comes from Jira figures, which the mock adapter does not change; the event is what the board records.
  await expect.poll(() => worklogEvents().some((ev) => ev.task === 'ABC-101' && ev.issue === 'ABC-109' && ev.minutes === 90)).toBe(true);
});

test('double click on Log sends one request to Jira', async ({ page }) => {
  let posts = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/worklog')) posts += 1;
  });

  await openWorklog(page);
  await page.getByLabel('Số giờ').fill('0.5');
  const log = page.getByRole('dialog').getByRole('button', { name: 'Log' });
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
