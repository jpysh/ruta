import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

async function signedIn(page: Page, request: APIRequestContext) {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  const headers = { Authorization: `Bearer ${token}` };
  return {
    get: async (path: string) => (await request.get(`/api${path}`, { headers })).json(),
    post: async (path: string, data: unknown) => (await request.post(`/api${path}`, { headers, data })).json(),
    del: (path: string) => request.delete(`/api${path}`, { headers }),
  };
}

// From 17:00 left To at 08:00, and Add was refused (25 Dec).
test('moving the start of a class moves its end, never past the last time', async ({ page, request }) => {
  await signedIn(page, request);
  await page.goto('/admin/events');
  await page.getByRole('button', { name: 'Add event' }).click();
  const from = page.getByRole('dialog').locator('select').nth(0), to = page.getByRole('dialog').locator('select').nth(1);
  await to.selectOption('08:30');
  await from.selectOption('17:00');
  await expect(to).toHaveValue('18:30');
  await from.selectOption('23:30');
  await expect(to).toHaveValue('23:45');
});

// Deleting a class said nothing and could not be undone (25 Dec).
test('a deleted class comes back from Undo the same in every field', async ({ page, request }) => {
  const call = await signedIn(page, request);
  const [a, b] = await call.get('/staff'), [p] = await call.get('/patients'), [room] = await call.get('/rooms');
  const made = await call.post('/program-events', {
    activity_name: 'Undo Test Class', start_time: '05:15', end_time: '05:45', recurrence: 'weekly', weekdays: ['tuesday', 'friday'], start_date: '2030-04-02', end_date: '2030-05-31',
    staff_id: a.id, staff_scope: 'custom', staff_ids: [a.id, b.id], patients_scope: 'custom', patient_ids: [p.id], room_id: room.id, notes: 'Bring a mat', audience: 'all', required_amenities: ['Mats'], is_optional: true,
  });
  const ours = async () => (await call.get('/program-events')).filter((e: { activity_name: string }) => e.activity_name === made.activity_name);
  try {
    await page.goto('/admin/events');
    await page.getByRole('button', { name: /^Undo Test Class/ }).click();
    await page.getByRole('button', { name: 'Delete this event' }).click();
    const said = page.locator('[data-sonner-toast]').filter({ hasText: 'Undo Test Class deleted' });
    await expect(said).toBeVisible();
    expect(await ours()).toHaveLength(0);
    await said.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: /^Undo Test Class/ })).toBeVisible();
    const [back] = await ours();
    expect({ ...back, id: made.id }).toEqual(made);
  } finally { for (const e of await ours()) await call.del(`/program-events/${e.id}`); }
});

// One tap closed every public holiday with nothing said of what was booked, and no way back (25 Dec).
test('closing on public holidays says what is booked, names a day that failed, and Undo opens only its own', async ({ page, request }) => {
  const call = await signedIn(page, request);
  const days = ['2030-04-02', '2030-04-03', '2030-04-04'];
  const ours = async () => (await call.get('/timeoff')).filter((t: { entity_type: string; start_date: string | null }) => t.entity_type === 'center' && days.includes(String(t.start_date).slice(0, 10)));
  await page.route('**/api/holidays/india', (r) => r.fulfill({ json: [{ date: days[0], name: 'First Feast' }, { date: days[1], name: 'Second Feast' }] }));
  let refuse = true;
  await page.route('**/api/timeoff/impact?*', (r) => r.fulfill(refuse ? { status: 500, json: {} } : { json: { treatments: r.request().url().includes(days[0]) ? 3 : 2 } }));
  await page.route('**/api/timeoff', (r) => (r.request().method() === 'POST' && r.request().postDataJSON().date === days[1] ? r.fulfill({ status: 500, json: { error: 'no' } }) : r.continue()));
  await call.post('/timeoff', { entity_type: 'center', entity_id: null, date: days[2], start_date: days[2], end_date: days[2], start_time: null, end_time: null, description: 'Own day' });
  try {
    await page.goto('/admin/timeoff');
    await page.getByRole('button', { name: /^Centre closed days/ }).click();
    const sheet = page.getByRole('dialog');
    // A count that fails is said, never "Counting…" for ever, and the days can still be closed.
    await expect(sheet.getByText(/could not be counted\. You can still close them/)).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Close on 2 public holidays' })).toBeEnabled();
    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    refuse = false;
    await page.getByRole('button', { name: /^Centre closed days/ }).click();
    await expect(sheet.getByText(/^5 treatments are booked on those days/)).toBeVisible();
    await sheet.getByRole('checkbox', { name: /Second Feast/ }).uncheck();
    await expect(sheet.getByText(/^3 treatments are booked on that day/)).toBeVisible();
    await sheet.getByRole('checkbox', { name: /Second Feast/ }).check();
    await sheet.getByRole('button', { name: 'Close on 2 public holidays' }).click();
    const said = page.locator('[data-sonner-toast]').filter({ hasText: 'Centre closed on 1 day. Not closed: Second Feast, Wed 3 Apr' });
    await expect(said).toBeVisible();
    expect(await ours()).toHaveLength(2);
    await said.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => (await ours()).map((t: { description: string }) => t.description)).toEqual(['Own day']);
  } finally { for (const t of await ours()) await call.del(`/timeoff/${t.id}`); }
});
