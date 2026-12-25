import { test, expect } from '@playwright/test';
import { centreDay, centreTime } from './centre';

/** 25 Dec 2026: "add a stay" and Re-book blanked the whole app, and no test opened either. */
test('a stay is added to a guest with none, and a returning guest is booked again @smoke', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.clock.setFixedTime(centreTime(centreDay(), '08:00'));
  const guests = [
    { name: 'Nostay Browser', stay: undefined, row: /^Stay/ },
    { name: 'Returning Browser', stay: { start_date: centreDay(-20), end_date: centreDay(-14) }, row: /^New stay/ },
  ];
  const ids: string[] = [];
  try {
    for (const g of guests) {
      const made = await (await request.post('/api/patients', { headers, data: { name: g.name, gender: 'female', stay: g.stay } })).json();
      ids.push(made.id);
      await page.goto('/admin/patients');
      await page.getByRole('button', { name: 'Search patients' }).first().click();
      await page.getByRole('textbox').first().fill(g.name);
      await page.getByRole('button', { name: new RegExp(`^${g.name}`) }).first().click();
      await page.getByRole('dialog').getByRole('button', { name: g.row }).click();
      await page.getByRole('dialog').last().getByRole('button', { name: 'Add the stay' }).click();
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Stay added for' })).toBeVisible();
    }
  } finally {
    // They have a stay by now, so they are removed, not deleted.
    for (const id of ids) await request.post(`/api/patients/${id}/remove`, { headers, data: {} });
  }
});
