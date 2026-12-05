import net from 'node:net';
import os from 'node:os';
import { expect, type Page, test } from '@playwright/test';

// One pass over the spec's feature checklist ("Danh sách tính năng phải giữ") on /, with the mock adapter and the
// shared fixtures. Items that another spec already drives end to end are checked here only for the control: it renders,
// and where it is cheap it opens or acts. Nothing here moves ABC-101 or confirms a Jira write: transition-move.spec
// needs ABC-101's proposals to be there, and worklog/transition writes stay with their own specs.
// Not reachable with these fixtures (see the spec file's ⚠️ notes): WIP over the limit, the Jira error banner, the agent
// adapter's sync and queue, a running or stalled agent (⏹ Huỷ, stall/silent warnings), a card log (📜 Log), resumable
// sessions (↻ / phiên mới), a harness without a permission scope (⚠️ on the runner), the end-of-day worklog reminder,
// and real notification permission.

const PORT = Number(process.env.E2E_PORT || 4390);

async function openNext(page: Page) {
  await page.goto('/');
  await expect(page.locator('article[data-key="ABC-101"]')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await openNext(page);
});

test('header: sprint, WIP, connection and 🔔 are there; ↻ reloads and answers with a toast', async ({ page }) => {
  await expect(page.getByTestId('sprint')).toContainText('Sprint 48 (mock)');
  await expect(page.getByText('Slot 2/2 · Review 1/1', { exact: true })).toBeVisible();
  await expect(page.getByText('Chưa đồng bộ Jira')).toBeVisible();
  // Permission is up to the browser: the bell only has to render and not raise a page error (see run.spec).
  await expect(page.getByRole('button', { name: /Bật thông báo|Đã bật|Bị chặn/ })).toBeVisible();

  await page.getByRole('button', { name: 'Tải lại sprint' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã tải lại sprint' })).toBeVisible();
});

test('⚙ Agents: harness, model and Bật per agent; a switch goes off and on again', async ({ page }) => {
  await page.getByRole('button', { name: 'Agents' }).click();
  const dialog = page.getByRole('dialog');
  const row = dialog.locator('[data-agent="reviewer"]');
  await expect(row.locator('select')).toBeVisible();
  await expect(row.getByLabel('Model')).toBeVisible();
  const enabled = row.locator('input[type="checkbox"]');
  await expect(enabled).toBeChecked();

  // Off, then on again: the temp agents file ends as it started. Each switch is saved on its own.
  const off = page.waitForResponse((res) => res.url().endsWith('/api/agents') && res.request().method() === 'POST');
  await enabled.uncheck();
  expect((await off).ok()).toBe(true);
  const on = page.waitForResponse((res) => res.url().endsWith('/api/agents') && res.request().method() === 'POST');
  await enabled.check();
  expect((await on).ok()).toBe(true);
  await expect(enabled).toBeChecked();
});

test('📋 Báo cáo opens the report; ⏳ Tiến trình lists finished work and clears it', async ({ page }) => {
  await page.getByRole('button', { name: /Báo cáo/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 📝 Editor is a tracked request: it leaves a finished item in the panel (the fake editor command is `echo`).
  // It lives in the card drawer, not on the board card.
  await page.locator('article[data-key="ABC-102"]').getByRole('button', { name: 'Bộ lọc danh sách đơn hàng' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Editor' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /Tiến trình/ }).click();
  const panel = page.getByRole('complementary', { name: 'Tiến trình' });
  await expect(panel.getByText('Mở editor · ABC-102')).toBeVisible();
  // Clearing keeps running items: wait until the request has finished (its row shows ✓).
  await expect(panel.getByText('✓', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Xoá mục đã xong' }).click();
  await expect(panel.getByText('Mở editor · ABC-102')).toHaveCount(0);
  await expect(panel.getByText('Chưa có tiến trình nào.')).toBeVisible();
});

test('card: phase strip, step label, time badge, cached context and 📄 doc render on ABC-101', async ({ page }) => {
  const card = page.locator('article[data-key="ABC-101"]');
  for (const phase of ['Analyze', 'Design', 'Implement', 'Self test']) {
    await expect(card.getByText(phase, { exact: false }).first()).toBeVisible();
  }
  await expect(card.getByText('Bước: Self test (P10)')).toBeVisible();
  await expect(card.getByText(/còn 3h \/ OE 8h/)).toBeVisible();
  // The board card shows 3 doc chips; the rest, the cached context included, are listed in the drawer's overview.
  await expect(card.getByRole('button', { name: /^\+\d+ tài liệu$/ })).toBeVisible();
  await card.getByRole('button', { name: 'Màn hình đăng nhập bằng SSO' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByRole('button', { name: /Đặc tả luồng đăng nhập/ })).toBeVisible();
  await expect(drawer.getByRole('button', { name: /analysis\.md/ })).toBeVisible();
});

test('card: ▶ suggested action asks for a note and Huỷ starts nothing; ⋯ menu groups by agent', async ({ page }) => {
  const card = page.locator('article[data-key="ABC-101"]');
  await card.getByRole('button', { name: 'Checklist test' }).click();
  const note = page.getByRole('dialog');
  await expect(note.getByText(/ABC-101 · /)).toBeVisible();
  await note.getByRole('button', { name: 'Huỷ' }).click();
  await expect(note).toHaveCount(0);

  await card.getByRole('button', { name: /Chạy agent/ }).click();
  await expect(page.getByRole('menu').getByText('test-assistant', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('card: 🔀 Diff renders on the card with a worktree, 📝 Editor only in the drawer; ⏱ Giờ opens the worklog form', async ({ page }) => {
  const withWorktree = page.locator('article[data-key="ABC-102"]');
  await expect(withWorktree.getByRole('button', { name: 'Diff' })).toBeVisible();
  await expect(withWorktree.getByRole('button', { name: 'Editor' })).toHaveCount(0);
  await withWorktree.getByRole('button', { name: 'Bộ lọc danh sách đơn hàng' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Editor' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.locator('article[data-key="ABC-101"]').getByRole('button', { name: 'Giờ' }).click();
  await expect(page.getByRole('heading', { name: '⏱ Log giờ · ABC-101' })).toBeVisible();
  await expect(page.getByLabel('Log vào')).toHaveValue(/^ABC-1(09|14)$/);
  await expect(page.getByLabel('Số giờ')).toBeVisible();
  await expect(page.getByLabel('Đặt lại còn lại (giờ) — để trống: tự tính')).toBeVisible();
  await expect(page.getByLabel('Comment')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: '⏱ Log giờ · ABC-101' })).toHaveCount(0);
});

test('transition: ABC-101 proposal opens the confirm dialog; closing it writes nothing', async ({ page }) => {
  const card = page.locator('article[data-key="ABC-101"]');
  await card.getByRole('button', { name: 'Xem & xác nhận' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Cập nhật trạng thái sub-task · ABC-101')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Ghi lên Jira' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Huỷ' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Xem & xác nhận' })).toBeVisible();
});

test('days off: five Mon–Fri boxes of the week', async ({ page }) => {
  // The boxes live in the Capacity popover, closed until the trigger is clicked.
  await page.getByRole('button', { name: /tuần này/ }).click();
  const boxes = page.locator('input[data-act="day-off"]');
  await expect(boxes).toHaveCount(5);
  for (const wd of ['T2', 'T3', 'T4', 'T5', 'T6']) {
    await expect(page.getByTitle('Ngày nghỉ').filter({ hasText: new RegExp(`^${wd} \\d\\d/\\d\\d$`) })).toHaveCount(1);
  }
});

test('security: POST needs the token and a local Origin; no third-party requests from the page', async ({ page, request }) => {
  const external: string[] = [];
  page.on('request', (req) => {
    const { protocol, hostname } = new URL(req.url());
    if (protocol !== 'data:' && protocol !== 'blob:' && hostname !== 'localhost' && hostname !== '127.0.0.1') external.push(req.url());
  });
  await openNext(page);
  await expect(page.locator('article[data-key="ABC-101"]')).toBeVisible();
  expect(external).toEqual([]);

  // Re-post the current days off: a no-op that proves the token and Origin are what the page sends.
  const state = await (await request.get('/api/state')).json();
  const days = state.capacity.daysOff as string[];
  const html = await (await request.get('/')).text();
  const token = /name="wm-token" content="([^"]+)"/.exec(html)?.[1] ?? '';
  expect(token.length).toBeGreaterThan(0);
  const origin = `http://localhost:${PORT}`;
  const post = (headers: Record<string, string>) =>
    request.post('/api/days-off', { headers: { 'Content-Type': 'application/json', ...headers }, data: { days } });

  expect((await post({ Origin: origin })).status()).toBe(403);
  expect((await post({ Origin: 'http://evil.example', 'x-wm-token': token })).status()).toBe(403);
  expect((await post({ Origin: origin, 'x-wm-token': token })).ok()).toBe(true);
});

test('security: the board does not answer on a non-loopback address', async () => {
  const ips = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i?.address ?? '');
  test.skip(ips.length === 0, 'this machine has no non-loopback IPv4 address to try');
  for (const ip of ips) {
    const code = await new Promise<string>((resolve) => {
      const socket = net.connect({ host: ip, port: PORT });
      socket.once('connect', () => {
        socket.destroy();
        resolve('connected');
      });
      socket.once('error', (err: NodeJS.ErrnoException) => resolve(err.code ?? 'error'));
    });
    expect(code, ip).not.toBe('connected');
  }
});
