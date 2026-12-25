import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

/**
 * Opening the day after closing read everything twice: once for today, again when the centre's hours moved it to
 * tomorrow (25 Dec). Fixed at 21:00 on Tue 12 Mar 2030, on the centre's own clock.
 */
test('the day reads each thing once, and still reads again on a change of day and on coming back', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  const { timezone } = await (await request.get('/api/settings', { headers: { Authorization: `Bearer ${token}` } })).json();
  const utc = Date.parse('2030-03-12T21:00:00Z');
  const shown = Date.parse(`${new Date(utc).toLocaleString('sv-SE', { timeZone: timezone }).replace(' ', 'T')}Z`);
  await page.clock.install({ time: new Date(utc - (shown - utc)) });
  let calls: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) calls.push(u.pathname.slice(4) + u.search); });
  const count = (start: string) => calls.filter((c) => c.startsWith(start)).length;
  const lists = ['/therapies', '/staff', '/rooms', '/patients'];

  await page.goto('/admin/schedule');
  // Opened on the planning day, not the day that has closed.
  await expect.poll(() => page.locator('[aria-pressed=true]').first().getAttribute('aria-label')).toBe('Wed 13 Mar');
  // Time off is the last read of an opening.
  await expect.poll(() => count('/holidays')).toBe(1);
  await page.waitForLoadState('networkidle');
  for (const path of [...lists, '/appointments?from=', '/attention', '/timeoff', '/replan/summary', '/day-check?date=2030-03-13']) expect(calls.filter((c) => c === path || (path.includes('?') || ['/replan/summary', '/attention'].includes(path)) && c.startsWith(path)), path).toHaveLength(1);
  expect(count('/day-check?date=2030-03-12'), 'the closed day is not checked').toBe(0);
  expect(calls.length, calls.join('\n')).toBeLessThanOrEqual(27);

  calls = [];
  await page.getByRole('button', { name: 'Thu 14 Mar', exact: true }).first().click();
  await expect.poll(() => count('/day-check?date=2030-03-14')).toBe(1);
  await expect.poll(() => count('/holidays')).toBe(1);
  expect(calls.filter((c) => lists.includes(c))).toEqual([]);

  calls = [];
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => count('/appointments?date=2030-03-14')).toBe(1);
  await expect.poll(() => count('/day-check?date=2030-03-14')).toBeGreaterThanOrEqual(1);
  // Something may have changed meanwhile, so the next day reads the lists again.
  calls = [];
  await page.getByRole('button', { name: 'Fri 15 Mar', exact: true }).first().click();
  await expect.poll(() => lists.map(count)).toEqual([1, 1, 1, 1]);
});
