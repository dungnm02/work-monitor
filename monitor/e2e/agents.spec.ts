import { expect, type Locator, type Page, test } from '@playwright/test';

// ⚙ Agents writes the temp agents file (RUNNER_AGENTS_FILE). The skill editor reads the real .agents/skills, so
// these specs never press Lưu in it: they check the locked parts and cancel.
const MODEL = 'e2e-model-4397';

async function openAgents(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Agents' }).click();
  const dialog = page.getByRole('dialog');
  // The dialog's sr-only title and its visible heading share the name: check the visible one (rendered last).
  await expect(dialog.getByRole('heading', { name: 'Agents', exact: true }).last()).toBeVisible();
  return dialog;
}

function rowOf(dialog: Locator, name: string): Locator {
  return dialog.locator(`[data-agent="${name}"]`);
}

test('agents: a model change is saved and still there after reload', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('article[data-key]').first()).toBeVisible();

  let dialog = await openAgents(page);
  const model = rowOf(dialog, 'code-reviewer').getByLabel('Model');
  await model.fill(MODEL);
  const saved = page.waitForResponse((res) => res.url().endsWith('/api/agents') && res.request().method() === 'POST');
  await model.blur();
  expect((await saved).ok()).toBe(true);

  await page.reload();
  await expect(page.locator('article[data-key]').first()).toBeVisible();
  dialog = await openAgents(page);
  await expect(rowOf(dialog, 'code-reviewer').getByLabel('Model')).toHaveValue(MODEL);

  // Back to the default so the temp file ends as it started.
  await rowOf(dialog, 'code-reviewer').getByLabel('Model').fill('');
  await rowOf(dialog, 'code-reviewer').getByLabel('Model').blur();
  await expect
    .poll(
      async () =>
        (await (await page.request.get('/api/state')).json()).runner.agents.find((a: { name: string }) => a.name === 'code-reviewer')
          .model || '',
    )
    .toBe('');
});

test('skill editor: locked Report status is read-only and cancel leaves the skill alone', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('article[data-key]').first()).toBeVisible();

  const dialog = await openAgents(page);
  await rowOf(dialog, 'code-reviewer').getByRole('button', { name: 'Sửa skill' }).click();

  const description = page.getByLabel('Description');
  await expect(description).toBeVisible();
  await expect(page.getByRole('textbox', { name: /Report status/ })).toHaveCount(0);
  await expect(page.getByText('🔒 Report status (Work Monitor) — board đọc phần này, không sửa được')).toBeVisible();

  await page.getByRole('button', { name: 'Huỷ' }).click();
  await expect(description).toHaveCount(0);
  // Closing the skill returns to ⚙ Agents, the dialog it was opened from.
  // The dialog's sr-only title and its visible heading share the name: check the visible one (rendered last).
  await expect(dialog.getByRole('heading', { name: 'Agents', exact: true }).last()).toBeVisible();
  await expect(rowOf(dialog, 'code-reviewer')).toBeVisible();
});
