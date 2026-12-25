import { test, expect, type Page } from '@playwright/test';

/** Sheets and new days leave from the phone (#1427): the app opens the share sheet or WhatsApp, and sends nothing itself. */
test.use({ viewport: { width: 375, height: 812 }, timezoneId: 'Asia/Kolkata' });

async function signedIn(page: Page, request: import('@playwright/test').APIRequestContext) {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
}
const openPrint = async (page: Page) => {
  await page.goto('/admin/schedule');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Print (the day's|tomorrow's) sheets/ }).click();
};

test('Share hands the PDF to the phone, and shows only where the phone can', async ({ page, request, browser }) => {
  await signedIn(page, request);
  await page.addInitScript(() => {
    const w = window as unknown as { shared: { name: string; type: string; size: number }[] };
    w.shared = [];
    navigator.canShare = (d) => !!d?.files?.length;
    navigator.share = async (d) => { for (const f of d?.files ?? []) w.shared.push({ name: f.name, type: f.type, size: f.size }); };
  });
  await openPrint(page);
  await expect(page.getByRole('dialog').getByText(/hold health details/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Share the therapist sheet' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { shared: { name: string; type: string; size: number }[] }).shared), { timeout: 20000 })
    .toEqual([{ name: expect.stringMatching(/^ayurcalm-therapist-rota-.*\.pdf$/), type: 'application/pdf', size: expect.any(Number) }]);

  const other = await (await browser.newContext()).newPage();
  await signedIn(other, request);
  await other.addInitScript(() => { Object.defineProperty(navigator, 'canShare', { value: undefined }); });
  await openPrint(other);
  await expect(other.getByRole('button', { name: 'Print all sheets' })).toBeVisible();
  await expect(other.getByRole('button', { name: /^Share/ })).toHaveCount(0);
  await other.context().close();
});

// The answers are written here, so the demo's day is untouched: the server's side is whoToTell.test.ts.
const NEWS = {
  people: [{ id: 'a', name: 'Meera Nair', phone: '98765 43210', token: 'e2e-token-e2e-token-e2e', dates: ['2030-04-09'] }],
  uncovered: [{ date: '2030-04-09', start_time: '12:00', who: 'Riya Shah — Njavarakizhi', why: 'No other therapist is trained in Njavarakizhi. It can be cancelled.' }],
};
const markOut = async (page: Page) => {
  await page.route('**/api/timeoff', (r) => (r.request().method() === 'POST'
    ? r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'e2e', replan: [{ batch_id: '00000000-0000-4000-8000-000000000001', moved: [{}] }] }) }) : r.continue()));
  await page.route('**/api/replan/tell', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(NEWS) }));
  // Morning at the centre: "On leave" is offered only while treatments are still ahead, so an evening run found no button.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  await page.clock.setFixedTime(new Date(`${today}T08:00:00+05:30`));
  await page.goto('/admin/schedule');
  await page.getByRole('button', { name: /^Show the day by/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Therapist', exact: true }).click();
  await page.getByRole('button', { name: / on leave$/ }).first().click();
  return page.getByRole('dialog', { name: 'Send the new day' });
};

test('after a fix, each therapist whose day changed has one tap to WhatsApp with their link', async ({ page, request }) => {
  await signedIn(page, request);
  const sheet = await markOut(page);
  const row = sheet.getByRole('link', { name: /Meera Nair/ });
  const href = decodeURIComponent((await row.getAttribute('href'))!);
  expect(href).toContain('https://wa.me/919876543210?text=Meera, your day has changed (Tue 9 Apr)');
  expect(href).toContain('/l/e2e-token-e2e-token-e2e?date=2030-04-09');
  expect(href).not.toContain('Riya');
});

test('after a fix, a patient left without cover is named with the reason', async ({ page, request }) => {
  await signedIn(page, request);
  const sheet = await markOut(page);
  await expect(sheet.getByText('12:00 · Riya Shah — Njavarakizhi')).toBeVisible();
  await expect(sheet.getByText(/No other therapist is trained in Njavarakizhi/)).toBeVisible();
});
