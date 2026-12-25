import { test, expect } from '@playwright/test';
import { centreDay } from './centre';

/** 25 Dec 2026: a therapy whose only day was closed read "Already booked next week". The plan is made up, so no holiday is left behind. */
test('a line left out for a closed day is not called booked', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  await page.setViewportSize({ width: 375, height: 812 });
  const made = await (await request.post('/api/patients', { headers, data: { name: 'Closedday Browser', gender: 'female', stay: { start_date: centreDay(0), end_date: centreDay(14) } } })).json();
  const line = { from_therapy_id: 'a', therapy_id: 'a', therapy_name: 'Abhyanga', start_time: '10:00', staff_name: 'Asha', sessions: [], missing: [], skipped: [{ date: '2030-03-12', why: 'The centre is closed' }] };
  const plan = { from: '2030-03-12', to: '2030-03-16', brief: null, lines: [line], review: null, reviews: [], reviews_missing: [], consulted: true, days_left: 5, days_off: [], not_for: [], booked: [], doctors: [], prescriber_id: null, diet: { from: '2030-03-12', now: null, purification: false, food_limits: null } };
  try {
    await page.route(/\/next-week\?/, (r) => r.fulfill({ json: plan }));
    await page.goto('/admin/patients');
    await page.getByRole('button', { name: 'Search patients' }).first().click();
    await page.getByRole('textbox').first().fill('Closedday Browser');
    await page.getByRole('button', { name: /^Closedday Browser/ }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Plan next week' }).click();
    const sheet = page.getByRole('dialog').last();
    await expect(sheet.getByText('Not booked: Tue 12 Mar: the centre is closed')).toBeVisible();
    await expect(sheet.getByText(/Already booked|All booked already/)).toHaveCount(0);
  } finally {
    await request.post(`/api/patients/${made.id}/remove`, { headers, data: {} });
  }
});
