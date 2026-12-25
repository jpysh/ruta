import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

// Lost signal read as an empty centre and a silent save (#931). The cut is played by aborting every API call after the day has loaded.
test('no signal keeps the day on screen, says so, and a save says it was not saved', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  await page.goto('/admin/schedule');
  const rows = page.getByRole('button', { name: /^\d\d:\d\d/ });
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();
  await page.route(/\/api\/(?!health)/, (r) => r.abort('connectionfailed'));
  await page.route(/\/api\/health/, (r) => r.abort('connectionfailed'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText(/Offline, showing as of \d\d:\d\d/)).toBeVisible({ timeout: 15000 });
  await expect(rows).toHaveCount(before);
  await expect(page.getByText('Nothing booked')).toHaveCount(0);
  const status = await page.evaluate(async () => (await fetch('/api/patients', { method: 'POST', body: '{}' })).status);
  expect(status).toBe(503);
  await expect(page.getByText(/nothing was saved/i)).toBeVisible();
});

// An answer that left before the signal went and landed after it cleared the line while the phone was still offline (25 Dec).
test('a late answer from before the cut does not take the offline line away, and the signal coming back does', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  await page.goto('/admin/schedule');
  await expect(page.getByRole('button', { name: /^\d\d:\d\d/ }).first()).toBeVisible();
  let letGo = () => {};
  const held = new Promise<void>((r) => { letGo = r; });
  await page.route('**/api/therapies?late=1', async (r) => { await held; await r.fulfill({ json: [] }); });
  await page.evaluate(() => { (window as never as { late: Promise<number> }).late = fetch('/api/therapies?late=1').then((r) => r.status); });
  const cut = /\/api\/(?!therapies\?late)/;
  await page.route(cut, (r) => r.abort('connectionfailed'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const line = page.getByText(/Offline, showing as of \d\d:\d\d/);
  await expect(line).toBeVisible();
  letGo();
  expect(await page.evaluate(() => (window as never as { late: Promise<number> }).late)).toBe(200);
  await page.waitForTimeout(300);
  await expect(line).toBeVisible();
  await page.unroute(cut);
  await expect(line).toHaveCount(0, { timeout: 20000 });
});

test('a day check that fails says so, and is not a day with nothing wrong', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  // Fails until the button is tapped: the page also reads again by itself, which must not be what clears it here.
  await page.addInitScript(() => document.addEventListener('click', (e) => { if ((e.target as HTMLElement).textContent === 'Check again') (window as never as { tapped: boolean }).tapped = true; }, true));
  await page.route('**/api/day-check?*', async (r) => (await page.evaluate(() => (window as never as { tapped?: boolean }).tapped)) ? r.continue() : r.fulfill({ status: 500, json: { error: 'no' } }));
  await page.goto('/admin/schedule');
  await expect(page.getByText('Problems could not be checked')).toBeVisible();
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText('Problems could not be checked')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' }); // the page may be reading again by itself as the test ends
});
