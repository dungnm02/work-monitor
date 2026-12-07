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
          // The new board puts cards with a review risk first (docs/13 §5.4 R8): the card set is compared, not the order.
          [...s.querySelectorAll('article[data-key]')].map((a) => a.getAttribute('data-key')).sort(),
        ]),
      ),
    );
  return { sprint, columns };
}

test('the new board at / shows the same sprint and cards as /legacy', async ({ page }) => {
  await page.goto('/legacy');
  await expect(page.locator('article[data-key]').first()).toBeVisible();
  const old = await snapshot(page, '#sprint');

  await page.goto('/');
  await expect(page.locator('article[data-key]').first()).toBeVisible();
  // Xong is folded on the new board; open it so its cards are compared too.
  await page.getByRole('button', { name: 'Mở cột Xong' }).click();
  const next = await snapshot(page, '[data-testid="sprint"]');

  expect(old.sprint).toContain('Sprint 48 (mock)');
  expect(next).toEqual(old);
});

test('/assets 404s path traversal', async ({ request }) => {
  for (const path of [
    '/assets/%2e%2e%2fserver.js',
    '/assets/..%2fserver.js',
    '/assets/%2e%2e%2f%2e%2e%2fpackage.json',
    '/assets//etc/passwd',
    '/%2e%2e%2fserver.js',
  ]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(404);
  }
});

test('/next/ redirects to the new board at /', async ({ page }) => {
  await page.goto('/next/');
  await expect(page.locator('[data-testid="sprint"]')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
});
