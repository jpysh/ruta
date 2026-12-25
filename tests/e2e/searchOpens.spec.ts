import { test, expect } from '@playwright/test';
import { TZ, centreTime } from './centre';

/** Before anything is typed, Search opens on who arrives and who leaves today (story s15); a tap opens their card. */
test.use({ viewport: { width: 375, height: 812 }, timezoneId: TZ });

test("Search opens with today's arrivals and departures", async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  const today = '2030-04-09';
  await page.clock.install({ time: centreTime(today, '10:00') });
  // Real guests, so the card opens; the stays are written here, so the demo's own are untouched.
  const [arrives, leaves, visits, stays] = await (await request.get('/api/patients', { headers: { Authorization: `Bearer ${token}` } })).json();
  const stay = (start_date: string, end_date: string, more = {}) => [{ start_date: `${start_date}T00:00:00.000Z`, end_date: `${end_date}T00:00:00.000Z`, on_site: true, arriving_time: null, leaving_time: null, GuestRoom: null, ...more }];
  await page.route(`**/api/patients?resident_on=${today}`, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify([
    { ...arrives, name: 'Asha Arrives', Stays: stay(today, '2030-04-20', { arriving_time: '22:00', GuestRoom: { name: 'T1' } }) },
    { ...leaves, name: 'Lila Leaves', Stays: stay('2030-04-01', today, { leaving_time: '15:00' }) },
    { ...visits, name: 'Vik Visits', Stays: stay(today, today, { on_site: false }) },
    { ...stays, name: 'Sam Stays', Stays: stay('2030-04-01', '2030-04-20') },
  ]) }));
  await page.goto('/admin/schedule');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Search/ }).click();
  await expect(page.getByText('Arriving today')).toBeVisible();
  await expect(page.getByRole('button', { name: /Asha Arrives.*T1 · arrives 22:00 · leaves Sat 20 Apr/s })).toBeVisible();
  await expect(page.getByRole('button', { name: /Lila Leaves.*leaves 15:00/s })).toBeVisible();
  // A visit within the day is said once; someone in the middle of a stay is not news.
  await expect(page.getByRole('button', { name: /Vik Visits/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Sam Stays/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Lila Leaves/ }).click();
  await expect(page.getByRole('dialog', { name: leaves.name })).toBeVisible();
});
