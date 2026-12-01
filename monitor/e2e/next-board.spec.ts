import { expect, type Page, test } from '@playwright/test';

// Sprint text and card keys per column, as the page shows them.
async function snapshot(page: Page, sprintSelector: string) {
  const sprint = (await page.locator(sprintSelector).first().textContent())?.trim();
  const columns = await page
    .locator('section[data-col]')
    .evaluateAll((sections) =>
      Object.fromEntries(
        sections.map((s) => [
          s.getAttribute('data-col'),
          [...s.querySelectorAll('article[data-key]')].map((a) => a.getAttribute('data-key')),
        ]),
      ),
    );
  return { sprint, columns };
}

test('next shows the same sprint and cards as /', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('article[data-key]').first()).toBeVisible();
  const old = await snapshot(page, '#sprint');

  await page.goto('/next/');
  await expect(page.locator('article[data-key]').first()).toBeVisible();
  const next = await snapshot(page, '[data-testid="sprint"]');

  expect(old.sprint).toContain('Sprint 48 (mock)');
  expect(next).toEqual(old);
});

test('next 404s path traversal', async ({ request }) => {
  for (const path of ['/next/%2e%2e%2fserver.js', '/next/..%2fserver.js', '/next/%2e%2e%2f%2e%2e%2fpackage.json', '/next//etc/passwd']) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(404);
  }
});
