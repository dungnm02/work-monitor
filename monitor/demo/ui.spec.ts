import fs from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';

// Self-test of the new UI on the demo board (port 4318). No ▶ / Run is clicked: these specs never start an agent.
const SHOTS = path.join(__dirname, '.tmp', 'shots');

async function shot(page: Page, name: string): Promise<void> {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

// The card's title button opens the drawer (the key above it is a link, not a button).
async function openCard(page: Page, key: string): Promise<Locator> {
  const card = page.locator(`article[data-key="${key}"]`);
  await expect(card).toBeVisible();
  await card.locator('button').first().click();
  return page.getByRole('dialog');
}

test('doc wide + TOC', async ({ page }) => {
  await page.goto('/');
  const drawer = await openCard(page, 'ABC-101');
  await drawer.getByRole('button', { name: 'Tài liệu', exact: true }).click();
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', { name: 'Mở rộng' }).click();
  await expect(drawer.getByRole('button', { name: 'Thu nhỏ' })).toHaveAttribute('aria-pressed', 'true');

  const toc = drawer.getByRole('navigation', { name: 'Mục lục' });
  await expect(toc).toBeVisible();
  const entries = toc.locator('li button');
  expect(await entries.count()).toBeGreaterThanOrEqual(6);
  const last = entries.last();
  const lastText = (await last.textContent())?.trim() ?? '';
  await last.click();
  await expect(drawer.getByRole('heading', { name: lastText, exact: true }).last()).toBeInViewport();

  await page.reload();
  const card = page.locator('article[data-key="ABC-101"]');
  await expect(card).toBeVisible();
  await card.locator('button').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Tài liệu', exact: true }).click();
  const reopened = page.getByRole('dialog');
  await expect(reopened.getByRole('button', { name: 'Thu nhỏ' })).toHaveAttribute('aria-pressed', 'true');
  await expect(reopened.getByRole('navigation', { name: 'Mục lục' })).toBeVisible();

  await shot(page, 'doc-wide-toc');
});

test('zoom', async ({ page }) => {
  // A wide diagram puts streamdown's fullscreen toolbar off-screen at the default 1280 px viewport.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/');
  const drawer = await openCard(page, 'ABC-101');
  // The Tài liệu tab shows only the first doc; design.md opens from the doc chip in the overview.
  await drawer.locator('[title="design.md"]').click();

  const doc = page.getByRole('dialog', { name: /^ABC-101 · / });
  await expect(doc.getByRole('heading', { name: /design\.md · ABC-101/ })).toBeVisible();
  const mermaidBlock = doc.locator('[data-streamdown="mermaid-block"]').first();
  await expect(mermaidBlock.locator('svg').first()).toBeVisible({ timeout: 30_000 });

  await mermaidBlock.getByRole('button', { name: 'Phóng to', exact: true }).click();
  const zoom = doc.locator('[data-streamdown="mermaid-fullscreen"]');
  await expect(zoom).toBeVisible();
  // The overlay is portaled inside the Radix dialog, so its controls stay clickable (not inert).
  await zoom.getByRole('button', { name: 'Phóng to sơ đồ +' }).click();

  // Escape closes only the fullscreen overlay; the drawer stays open.
  await page.keyboard.press('Escape');
  await expect(zoom).toBeHidden();
  await expect(doc).toBeVisible();

  // The same block for a table: its fullscreen overlay shows the header row.
  const table = doc.locator('[data-streamdown="table-wrapper"]').first();
  await table.getByRole('button', { name: 'Phóng to', exact: true }).click();
  const tableZoom = doc.locator('[data-streamdown="table-fullscreen"]');
  await expect(tableZoom).toBeVisible();
  await expect(tableZoom.locator('th').first()).toBeVisible();

  await shot(page, 'zoom');
});

test('doc history: versions, diff and stale chip', async ({ page }) => {
  await page.goto('/');
  const drawer = await openCard(page, 'ABC-101');

  // PLAN.md was built on the first analysis.md: same single chip, ⚠ prefix and the reason in the tooltip.
  const stale = drawer.locator('[title="dựa trên analysis.md cũ"]');
  await expect(stale).toContainText('⚠ PLAN.md');

  await drawer.locator('[title="design.md"]').click();
  const doc = page.getByRole('dialog', { name: /^ABC-101 · / });
  await expect(doc.getByRole('heading', { name: /design\.md · ABC-101/ })).toBeVisible();

  // Three history commits touch design.md, newest first: v3 is selected by default.
  const picker = doc.getByRole('combobox', { name: 'Phiên bản' });
  await expect(picker).toBeVisible();
  await expect(picker.locator('option')).toHaveCount(3);
  await expect(picker.locator('option').first()).toContainText('v3 · design');
  await expect(picker.locator('option').last()).toContainText('v1 · design');

  // v2 has v1 before it: the diff shows what changed between the two, not the whole doc.
  const latest = await picker.inputValue();
  await picker.selectOption({ index: 1 });
  await expect(doc.getByRole('status')).toContainText('Đang xem bản cũ v2');
  await doc.getByRole('button', { name: 'So với bản trước' }).click();
  await expect(doc.getByRole('button', { name: /design\.md.*\+\d+/ })).toBeVisible();

  // The oldest version has no earlier one: the banner stays, the diff toggle is gone.
  await picker.selectOption({ index: 2 });
  await expect(doc.getByRole('status')).toContainText('Đang xem bản cũ v1');
  await expect(doc.getByRole('button', { name: 'So với bản trước' })).toHaveCount(0);

  // Back to the latest: no banner, v3 selected and the full doc rendered again.
  await doc.getByRole('button', { name: 'Về bản mới nhất' }).click();
  await expect(doc.getByRole('status')).toBeHidden();
  await expect(picker).toHaveValue(latest);
  await expect(doc.getByRole('heading', { name: 'ABC-101 — Design: SSO login' })).toBeVisible();

  await shot(page, 'doc-history');
});

test('diff ignore', async ({ page }) => {
  await page.goto('/');
  const drawer = await openCard(page, 'ABC-102');
  await drawer.getByRole('button', { name: 'Diff', exact: true }).first().click();

  const diff = page.getByRole('dialog', { name: /^ABC-102 · / });
  await expect(diff.getByRole('heading', { name: /Diff · ABC-102/ })).toBeVisible();
  await expect(diff.getByRole('button', { name: /src\/app\.ts/ })).toBeVisible();
  await expect(diff.getByRole('button', { name: /src\/order-filter\.ts/ })).toBeVisible();
  await expect(diff.getByRole('button', { name: /src\/filter\.ts/ })).toBeVisible();
  await expect(diff.getByRole('button', { name: /\.agent-work|dist\/|coverage\// })).toHaveCount(0);

  await shot(page, 'diff-ignore');
});

test('review patch', async ({ page }) => {
  await page.goto('/');
  const drawer = await openCard(page, 'ABC-112');
  await drawer.getByRole('button', { name: 'Diff', exact: true }).first().click();

  const diff = page.getByRole('dialog', { name: /^ABC-112 · / });
  await expect(diff.getByRole('heading', { name: /Diff · ABC-112/ })).toBeVisible();
  await expect(diff.getByRole('button', { name: /src\/theme\.ts/ })).toBeVisible();
  await expect(diff.getByRole('button', { name: /src\/dark-mode\.ts/ })).toBeVisible();

  await shot(page, 'review-patch');
});

test('PR branch suggestions', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('article[data-key="ABC-112"]');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: /Chạy agent/ }).click();
  await expect(page.getByRole('group', { name: 'Chuyển sang' }).getByRole('menuitem')).toHaveCount(5);
  await expect(page.getByRole('menuitem')).toHaveCount(6);
  await page.getByRole('menuitem').first().click();

  const dialog = page.getByRole('dialog');
  // The input is a textbox until the branch list arrives, then a combobox: label it, not the role.
  const branch = dialog.getByLabel('Nhánh PR');
  await expect(branch).toBeVisible();
  await expect(dialog.locator('datalist option')).toHaveCount(2);
  const suggestions = await dialog.locator('datalist option').evaluateAll((options) =>
    options.map((option) => (option as HTMLOptionElement).value).sort(),
  );
  expect(suggestions).toEqual(['feature/ABC-095-dark-mode', 'fix/ABC-095-contrast']);

  const runButton = dialog.getByRole('button', { name: 'Chạy' });
  await expect(runButton).toBeDisabled();
  await branch.fill('feature/ABC-095-dark-mode');
  await expect(runButton).toBeEnabled();

  // Close without starting anything.
  await dialog.getByRole('button', { name: 'Huỷ' }).click();
  await expect(dialog).toBeHidden();
  await shot(page, 'pr-branch-suggestions');
});

test('agents UI', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Agents' }).click();
  let dialog = page.getByRole('dialog');
  const row = dialog.locator('[data-agent="code-implementer"]');
  await expect(row).toBeVisible();

  const input = row.getByLabel('Agent của harness · code-implementer');
  await input.fill('coder');
  const saved = page.waitForResponse((res) => res.url().endsWith('/api/agents') && res.request().method() === 'POST');
  await input.blur();
  expect((await saved).ok()).toBe(true);

  await page.reload();
  await page.getByRole('button', { name: 'Agents' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.locator('[data-agent="code-implementer"]').getByLabel('Agent của harness · code-implementer')).toHaveValue('coder');

  // Clear it back (demo agents file only).
  const reopened = dialog.locator('[data-agent="code-implementer"]').getByLabel('Agent của harness · code-implementer');
  await reopened.fill('');
  const cleared = page.waitForResponse((res) => res.url().endsWith('/api/agents') && res.request().method() === 'POST');
  await reopened.blur();
  expect((await cleared).ok()).toBe(true);
  await expect
    .poll(async () => {
      const state = await (await page.request.get('/api/state')).json();
      return state.runner.agents.find((agent: { name: string }) => agent.name === 'code-implementer').agent || '';
    })
    .toBe('');

  await shot(page, 'agents-ui');
});

test('review design card', async ({ page }) => {
  await page.goto('/');
  const drawer = await openCard(page, 'ABC-111');
  await expect(drawer.locator('[title="review-design.md"]')).toBeVisible();
  await shot(page, 'review-design-card');
});
