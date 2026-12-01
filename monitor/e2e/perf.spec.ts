import { expect, test } from '@playwright/test';

// Run by `npm run perf` only (tag @perf): the normal e2e run skips it. CPU is throttled ×6 through CDP, the way a
// slow laptop sees the board. Budget for the doc dialog: click → marker visible in under 500 ms.
const DOC_BUDGET_MS = 500;
const CPU_THROTTLE = 6;
const RUNS = 3; // run 1 is cold (loads the dialog chunk); runs 2-3 are warm.

test.describe('@perf', () => {
  test('a 194 KB doc is visible within 500 ms at CPU x6', async ({ page }) => {
    await page.goto('/next/');
    const card = page.locator('article[data-key="ABC-101"]');
    await expect(card).toBeVisible();

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
    const doc = card.getByTitle('review-findings.md', { exact: true });
    const marker = page.getByRole('dialog').getByText('REVIEW_FINDINGS_MARKER');

    const timings: number[] = [];
    for (let i = 0; i < RUNS; i += 1) {
      const start = Date.now();
      await doc.click();
      await marker.waitFor({ state: 'visible' });
      timings.push(Date.now() - start);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
    }

    console.log(
      `[perf] doc review-findings.md (194 KB), CPU x${CPU_THROTTLE}, click → marker visible: ${timings
        .map((ms, i) => `${i === 0 ? 'cold' : 'warm'} ${ms} ms`)
        .join(', ')} (budget ${DOC_BUDGET_MS} ms)`,
    );
    for (const ms of timings) expect(ms).toBeLessThan(DOC_BUDGET_MS);

    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await cdp.detach();
  });
});
