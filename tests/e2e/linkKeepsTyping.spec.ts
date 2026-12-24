import { test, expect } from '@playwright/test';

/** The three-roles walk, 24 Dec: a doctor lost a paragraph and a guest their details by closing a sheet. */
test.use({ viewport: { width: 375, height: 812 } });

test('a plan and a guest\'s details outlive a closed sheet and a reload, and are forgotten once sent', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const linkOf = async (path: string) => (await (await request.post(`/api/${path}/link`, { headers })).json()).token as string;
  const doctor = (await (await request.get('/api/staff', { headers })).json()).find((s: { role: string; is_active: boolean }) => s.role === 'doctor' && s.is_active);
  const link = await linkOf(`staff/${doctor.id}`);
  const guest = (await (await request.get(`/api/public/link/${link}/round`)).json())[0] as { patient_id: string; name: string; plan: string | null };
  const words = 'Lighter from tomorrow, no steam.';

  await page.goto(`/l/${link}`);
  const row = page.getByRole('region', { name: 'Round' }).getByRole('button', { name: guest.name }).first();
  await row.click();
  await page.getByLabel('Plan for the coming week').fill(words);
  await page.keyboard.press('Escape');
  await expect(page.getByText('Your plan is not sent yet')).toBeVisible();
  await page.reload();
  await row.click();
  await expect(page.getByLabel('Plan for the coming week')).toHaveValue(words);
  await page.getByRole('button', { name: 'Save the plan' }).click();
  await expect(page.getByText('Plan saved.', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('draft:')))).toEqual([]);
  await request.put(`/api/public/link/${link}/round/${guest.patient_id}`, { data: { seen: false } }); // put back

  const theirs = await linkOf(`patients/${guest.patient_id}`);
  await page.goto(`/l/${theirs}`);
  await page.getByText('Your details').first().click();
  const id = page.getByLabel('Passport or ID number');
  const was = await id.inputValue();
  await id.fill('X0000000');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Not sent yet. Open and save.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.waitForTimeout(500); // the sheet steps back in history as it closes
  await page.reload();
  await page.getByText('Your details').first().click();
  await expect(id).toHaveValue('X0000000');
  expect(await page.evaluate(() => JSON.stringify(localStorage)), 'a passport number never stays on a shared phone').not.toContain('X0000000');
  await page.getByRole('button', { name: 'Save my details' }).click();
  await expect(page.getByText('The centre has your details', { exact: false })).toBeVisible();
  // The draft is gone. The page's own offline copy (staleCache.ts) then holds what the centre has, in this tab only, as the page itself shows it.
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('draft:')))).toEqual([]);
  await request.put(`/api/public/link/${theirs}/details`, { data: { id_number: was } });
});
