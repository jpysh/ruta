import { test, expect } from '@playwright/test';

/** The three-roles walk, 24 Dec: what a doctor typed in a discharge summary went with a closed sheet. */
test.use({ viewport: { width: 375, height: 812 } });

test('a discharge summary outlives a closed sheet and a reload, is forgotten once saved, and never covers a final one', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const doctor = (await (await request.get('/api/staff', { headers })).json()).find((s: { role: string; is_active: boolean }) => s.role === 'doctor' && s.is_active);
  const link = (await (await request.post(`/api/staff/${doctor.id}/link`, { headers })).json()).token as string;
  // The one leaving last, so no other test's "leaves today" is touched.
  const stay = (await (await request.get(`/api/public/link/${link}/discharges`)).json()).filter((s: { final: boolean }) => !s.final).at(-1) as { stay_id: string; name: string };
  const url = `/api/public/link/${link}/discharges/${stay.stay_id}`;
  const { no: _no, final: _final, ...was } = (await (await request.get(url)).json()).draft;
  const words = 'Sciatica, much eased.';
  const drafts = () => page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('draft:')));

  await page.goto(`/l/${link}`);
  const row = page.getByRole('region', { name: 'Discharge summaries' }).getByRole('button', { name: stay.name }).first();
  const field = page.getByLabel('Final diagnosis (optional)');
  await row.click();
  await expect(page.getByText('draft, the centre makes it final')).toBeVisible();
  await field.fill(words);
  await page.keyboard.press('Escape');
  await expect(page.getByText('Not sent yet', { exact: false })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.waitForTimeout(500); // the sheet steps back in history as it closes
  await page.reload();
  await row.click();
  await expect(field).toHaveValue(words);
  await page.getByRole('button', { name: 'Save the summary' }).click();
  await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
  await expect.poll(drafts).toEqual([]); // rows behind the sheet say "Saved" too, so the word alone proves nothing

  // Made final since: an old draft is neither shown nor kept.
  await page.evaluate((id) => sessionStorage.setItem(`draft:discharge:${id}`, JSON.stringify({ diagnosis: 'Old words' })), stay.stay_id);
  await page.route(`**${url}`, async (route) => {
    const res = await route.fetch();
    const view = await res.json();
    await route.fulfill({ response: res, json: { ...view, draft: { ...view.draft, final: true } } });
  });
  await page.reload();
  await row.click();
  await expect(field).toHaveValue(words);
  await expect.poll(drafts).toEqual([]);
  await request.put(url, { data: was }); // put back
});
