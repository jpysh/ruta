import { test, expect, type Page } from '@playwright/test';

/** #597: a full-day leave is saved on the day chosen, whatever zone the admin's phone is in. */
test.use({ viewport: { width: 375, height: 812 } });

const DAY = '2030-04-17';
for (const zone of ['America/New_York', 'Pacific/Auckland', 'Asia/Kolkata']) {
  test.describe(`leave day, phone in ${zone}`, () => {
    test.use({ timezoneId: zone });
    test('the request carries the chosen day, and no other', async ({ page, request }) => {
      const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
      const headers = { Authorization: `Bearer ${token}` };
      const signIn = async (p: Page) => {
        await p.goto('/login');
        await p.getByLabel('Email').fill('admin@example.com');
        await p.getByLabel('Password').fill('demo1234');
        await p.getByLabel('Password').press('Enter');
        await p.waitForURL(/\/admin/);
      };
      await signIn(page);
      // The response is awaited, not listened for: a handler still reading the body when the test ended threw "Test ended" and left the leave behind.
      const made = page.waitForResponse((r) => /\/api\/timeoff$/.test(r.url()) && r.request().method() === 'POST');
      await page.goto('/admin/timeoff');
      // Availability's one form (#695): who, then Some days, then the dates.
      await page.getByRole('button', { name: 'Mark not available' }).click();
      const sheet = page.getByRole('dialog').last();
      await sheet.getByRole('checkbox').first().click();
      await sheet.getByRole('button', { name: /^Next/ }).click();
      await sheet.getByRole('button', { name: 'Some days' }).click();
      await sheet.locator('input[type=date]').first().fill(DAY);
      await sheet.locator('input[type=date]').nth(1).fill(DAY);
      await sheet.getByRole('button', { name: /^Save(, fix later)?$/ }).click();
      const res = await made;
      const sent = res.request().postDataJSON() as { start_date: string; end_date: string };
      expect(sent.start_date.slice(0, 10)).toBe(DAY);
      expect(sent.end_date.slice(0, 10)).toBe(DAY);
      const madeId = (await res.json()).id;
      if (madeId) await request.delete(`/api/timeoff/${madeId}`, { headers });
    });
  });
}
