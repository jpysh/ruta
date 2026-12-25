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

test('the doctor meets the diagnosis first, and Print opens its page before the save, so a phone does not block it', async ({ page }) => {
  const view = { stay_id: 's1', patient_id: 'p1', name: 'Asha', from: '2030-03-01', to: '2030-03-07', days: 7, saved: false, doctor: null, draft: { meds_stay: [], meds_home: [], no: '', final: false, address: '1 Lake Road' } };
  let saved: Record<string, unknown> | null = null;
  await page.route('**/api/public/link/**', (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith('/round')) return r.fulfill({ json: [] });
    if (path.endsWith('/discharges')) return r.fulfill({ json: [{ stay_id: 's1', name: 'Asha', to: '2030-03-07', saved: false, final: false }] });
    if (path.endsWith('/s1')) { if (r.request().method() === 'PUT') saved = r.request().postDataJSON(); return r.fulfill({ json: view }); }
    return r.fulfill({ json: { who: { kind: 'doctor', name: 'Dr Rao' }, centre: 'Centre', date: '2030-03-04', today: '2030-03-04', now: '08:00', items: [] } });
  });
  // What was asked of the browser, and whether the save had already gone by then.
  await page.addInitScript(() => {
    const w = window as unknown as { tab: { location: { href: string } }; order: string[] };
    w.order = [];
    window.open = (() => { w.order.push('tab'); w.tab = { location: { href: '' } }; return w.tab; }) as unknown as typeof window.open;
    const real = window.fetch;
    window.fetch = (...a) => { if (a[1]?.method === 'PUT') w.order.push('save'); return real(...a); };
  });
  await page.goto('/l/anylinkanylinkanylinkany');
  await page.getByRole('button', { name: /^Asha/ }).click();
  await expect(page.getByLabel('Final diagnosis (optional)')).toBeInViewport();
  await expect(page.getByLabel('Address (optional)')).toHaveCount(0);
  // What is still blank is said above Print, and stops nothing.
  await expect(page.getByText('Still blank: condition, diagnosis, medicines to take home, follow-up, urgent care.')).toBeInViewport();
  await page.getByLabel('Final diagnosis (optional)').fill('Kati shool');
  await expect(page.getByText('Still blank: condition, medicines to take home, follow-up, urgent care.')).toBeInViewport();
  await page.getByRole('button', { name: 'Print summary' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { tab?: { location: { href: string } } }).tab?.location.href)).toMatch(/\/discharges\/s1\/pdf$/);
  expect(await page.evaluate(() => (window as unknown as { order: string[] }).order)).toEqual(['tab', 'save']);
  expect(saved).toMatchObject({ address: '1 Lake Road' }); // folded, not lost
  await page.getByRole('button', { name: /^Stay, address and payment/ }).click();
  await expect(page.getByLabel('Address (optional)')).toHaveValue('1 Lake Road');
});
