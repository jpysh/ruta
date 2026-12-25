import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

// A refused read (500, or 429 on a busy Wi-Fi) read as "No diet plans yet", "No guest rooms yet" and a blank Settings (25 Dec).
for (const [tab, api, said, never] of [
  ['diet', '**/api/diet-templates', 'The diet plans could not be read.', /No diet plans yet/],
  ['guestrooms', '**/api/guest-rooms/free?*', 'The guest rooms could not be read.', /No guest rooms yet/],
  ['settings', '**/api/settings', 'The settings could not be read.', null],
] as const) {
  test(`${tab}: a read that fails says so, and Try again brings the screen`, async ({ page, request }) => {
    const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
    await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
    // Refused until the button itself is tapped, so nothing else can be what clears the line.
    await page.addInitScript(() => document.addEventListener('click', (e) => { if ((e.target as HTMLElement).textContent === 'Try again') (window as never as { tapped: boolean }).tapped = true; }, true));
    await page.route(api, async (r) => (await page.evaluate(() => (window as never as { tapped?: boolean }).tapped)) ? r.continue() : r.fulfill({ status: 500, json: { error: 'no' } }));
    await page.goto(`/admin/${tab}`);
    const line = page.getByRole('alert').filter({ hasText: said });
    await expect(line).toBeVisible({ timeout: 15000 });
    if (never) await expect(page.getByText(never)).toHaveCount(0);
    await line.getByRole('button', { name: 'Try again' }).click();
    await expect(line).toHaveCount(0);
    await expect(page.getByText({ diet: 'General sattvic plan', guestrooms: 'This night', settings: 'Your centre' }[tab]).first()).toBeVisible();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });
}
