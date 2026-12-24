import { test, expect } from '@playwright/test';

/**
 * A treatment found by Search can be days away from the day on screen. Leave taken from
 * its card was saved on the day on screen, so today's therapist was marked out (#1419).
 */
test('leave from a searched treatment is saved on that treatment\'s day', async ({ page, request }) => {
  const api = '/api';
  const { token } = await (await request.post(`${api}/auth/login`, { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const day = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const names = new Map(((await (await request.get(`${api}/patients`, { headers })).json()) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  // The first later day with a treatment by one therapist, from the day after tomorrow: after closing the app shows tomorrow.
  let found: { who: string; date: string; time: string } | undefined;
  for (let n = 2; n < 8 && !found; n++) {
    const list = (await (await request.get(`${api}/appointments?date=${day(n)}`, { headers })).json()) as { patient_id: string; staff_id: string | null; start_time: string; status: string; co_staff_ids?: string[] }[];
    const a = list.find((x) => x.staff_id && x.status !== 'cancelled' && x.status !== 'no_show' && !(x.co_staff_ids || []).length);
    if (a) found = { who: names.get(a.patient_id)!, date: day(n), time: a.start_time };
  }
  expect(found, 'the demo has no treatment later this week').toBeTruthy();

  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  let sent: { date: string; start_time: string | null } | undefined;
  // Caught, not saved: the demo's day stays as it was for the other tests.
  await page.route('**/api/timeoff', (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    sent = r.request().postDataJSON();
    return r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Not saved in this test' }) });
  });
  await page.goto('/admin/schedule');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Search/ }).click();
  await page.getByRole('textbox', { name: 'Search' }).fill(found!.who);
  const heading = new Date(`${found!.date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');
  // The treatments of that day, listed under its own heading.
  const row = page.locator('section').filter({ has: page.getByText(heading, { exact: false }) }).last().getByRole('button').filter({ hasText: found!.time }).first();
  await row.click();
  await page.getByRole('dialog').getByRole('button', { name: /^Something wrong/ }).click();
  // Nobody can have missed a treatment that is still to come (#1414).
  await expect(page.getByRole('dialog').getByRole('button', { name: /didn't come/ })).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: /is on leave/ }).first().click();
  await expect(page.getByText('Not saved in this test')).toBeVisible();
  expect(sent).toMatchObject({ date: found!.date, start_time: null });
});
