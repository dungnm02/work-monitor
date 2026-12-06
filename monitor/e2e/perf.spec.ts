import { expect, test } from '@playwright/test';

// Run by `npm run perf` only (tag @perf): the normal e2e run skips it. CPU is throttled ×6 through CDP, the way a
// slow laptop sees the board. Budgets for the doc dialog, click → marker visible (user decision 2026-12-01):
// first open < 800 ms (mounts the dialog the first time), later opens < 500 ms.
const COLD_BUDGET_MS = 800;
const WARM_BUDGET_MS = 500;
const CPU_THROTTLE = 6;
const RUNS = 3; // run 1 is cold (loads the dialog chunk); runs 2-3 are warm.
// Diff dialog: click → first changed row of src/app.ts ('Xin chào') visible (ABC-102 in the runner fixture). Same CPU ×6 as the doc case.
const DIFF_BUDGET_MS = 1000;
const DIFF_CPU_THROTTLE = 6;
const DIFF_RUNS = 3;
const DIFF_FIRST_LINE = 'Xin chào';

test.describe('@perf', () => {
  test('a 194 KB doc is visible within 800 ms cold and 500 ms warm at CPU x6', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article[data-key="ABC-101"]');
    await expect(card).toBeVisible();

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
    // The card shows 3 doc chips; review-findings.md is listed in the drawer's overview. Opening the drawer is not timed.
    const more = card.getByRole('button', { name: 'Màn hình đăng nhập bằng SSO' });
    const doc = page.getByRole('dialog').getByTitle('review-findings.md', { exact: true });
    const marker = page.getByRole('dialog').getByText('REVIEW_FINDINGS_MARKER');

    const timings: number[] = [];
    for (let i = 0; i < RUNS; i += 1) {
      await more.click();
      await doc.waitFor({ state: 'visible' });
      const start = Date.now();
      await doc.click();
      await marker.waitFor({ state: 'visible' });
      timings.push(Date.now() - start);
      while ((await page.getByRole('dialog').count()) > 0) await page.keyboard.press('Escape');
    }

    console.log(
      `[perf] doc review-findings.md (194 KB), CPU x${CPU_THROTTLE}, click → marker visible: ${timings
        .map((ms, i) => `${i === 0 ? 'cold' : 'warm'} ${ms} ms`)
        .join(', ')} (budget cold ${COLD_BUDGET_MS} ms, warm ${WARM_BUDGET_MS} ms)`,
    );
    for (const [i, ms] of timings.entries()) expect(ms).toBeLessThan(i === 0 ? COLD_BUDGET_MS : WARM_BUDGET_MS);

    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await cdp.detach();
  });

  test('the 🔀 Diff of ABC-102 shows its first changed line within 1000 ms cold and warm at CPU x6', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article[data-key="ABC-102"]');
    await expect(card).toBeVisible();

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: DIFF_CPU_THROTTLE });
    const diff = card.getByRole('button', { name: 'Diff' });
    // A real diff row (library output), not the file header: the text is in the changed line of src/app.ts.
    const firstLine = page.getByRole('dialog').getByText(DIFF_FIRST_LINE, { exact: false });

    const timings: number[] = [];
    for (let i = 0; i < DIFF_RUNS; i += 1) {
      const start = Date.now();
      await diff.click();
      await firstLine.waitFor({ state: 'visible' });
      timings.push(Date.now() - start);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
    }

    console.log(
      `[perf] 🔀 Diff ABC-102, CPU x${DIFF_CPU_THROTTLE}, click → first diff line visible: ${timings
        .map((ms, i) => `${i === 0 ? 'cold' : 'warm'} ${ms} ms`)
        .join(', ')} (budget ${DIFF_BUDGET_MS} ms)`,
    );
    for (const ms of timings) expect(ms).toBeLessThan(DIFF_BUDGET_MS);

    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await cdp.detach();
  });
});
