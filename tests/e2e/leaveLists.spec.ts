import { test, expect, type APIRequestContext } from '@playwright/test';

/** #601: Availability lists what is not available by the centre's day, not the phone's midnight (#695 dropped Upcoming and Past). */
test.use({ viewport: { width: 375, height: 812 } });

/** A therapist with no leave of their own: two on one day are listed as one line, without this test's note. */
const someoneIn = async (request: APIRequestContext, headers: Record<string, string>) => {
  const off = new Set(((await (await request.get('/api/timeoff', { headers })).json()) as { entity_id: string | null }[]).map((t) => t.entity_id));
  return ((await (await request.get('/api/staff', { headers })).json()) as { id: string }[]).find((s) => !off.has(s.id))!;
};

for (const zone of ['America/New_York', 'Pacific/Auckland', 'Asia/Kolkata']) {
  test.describe(`leave lists, phone in ${zone}`, () => {
    test.use({ timezoneId: zone });
    test("today's is listed, yesterday's is gone", async ({ page, request }) => {
      const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
      const headers = { Authorization: `Bearer ${token}` };
      const settings = await (await request.get('/api/settings', { headers })).json();
      const ymd = (offset: number) => new Date(Date.now() + offset * 86400000).toLocaleDateString('en-CA', { timeZone: settings.timezone });
      const staff = await someoneIn(request, headers);
      const make = async (iso: string, note: string) => (await (await request.post('/api/timeoff', { headers, data: { entity_type: 'staff', entity_id: staff.id, date: iso, start_date: `${iso}T00:00:00.000Z`, end_date: `${iso}T00:00:00.000Z`, description: note, plan: false } })).json()).id as string;
      const [a, b] = [await make(ymd(0), 'Zonetoday'), await make(ymd(-1), 'Zoneyesterday')];
      try {
        await page.goto('/login');
        await page.getByLabel('Email').fill('admin@example.com');
        await page.getByLabel('Password').fill('demo1234');
        await page.getByLabel('Password').press('Enter');
        await page.waitForURL(/\/admin/);
        await page.goto('/admin/timeoff');
        const table = page.getByTestId('timeoff-table');
        await expect(table).toContainText('Zonetoday');
        await expect(table).not.toContainText('Zoneyesterday');
      } finally {
        for (const id of [a, b]) await request.delete(`/api/timeoff/${id}`, { headers });
      }
    });
  });
}

// #743: a part of today that has ended is over, not "Coming up".
test('a part of today that has ended is gone', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const settings = await (await request.get('/api/settings', { headers })).json();
  const iso = new Date().toLocaleDateString('en-CA', { timeZone: settings.timezone });
  const staff = await someoneIn(request, headers);
  const id = (await (await request.post('/api/timeoff', { headers, data: { entity_type: 'staff', entity_id: staff.id, date: iso, start_date: `${iso}T00:00:00.000Z`, end_date: `${iso}T00:00:00.000Z`, start_time: '00:00', end_time: '00:01', description: 'Zoneended', plan: false } })).json()).id as string;
  try {
    await page.goto('/login');
    await page.getByLabel('Email').fill('admin@example.com');
    await page.getByLabel('Password').fill('demo1234');
    await page.getByLabel('Password').press('Enter');
    await page.waitForURL(/\/admin/);
    await page.goto('/admin/timeoff');
    await expect(page.getByTestId('timeoff-table')).toBeVisible();
    await expect(page.getByTestId('timeoff-table')).not.toContainText('Zoneended');
  } finally {
    await request.delete(`/api/timeoff/${id}`, { headers });
  }
});
