import { test, expect, type Page } from '@playwright/test';

/** The first minutes of a new centre: each of these was a dead end or a wrong message (#1413). */
test.beforeEach(async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
});

test('Guest rooms is in the Menu before the centre has one', async ({ page }) => {
  await page.route(/\/api\/guest-rooms\/free/, (r) => r.fulfill({ json: [] }));
  await page.goto('/admin/schedule');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: /Guest rooms\s*None added yet/ })).toBeVisible();
});

test('a companion added is not said to have a consultation', async ({ page }) => {
  // Answered here, not saved: the demo stays as it was for the other tests.
  let sent: { companion?: boolean; consultation?: unknown } | undefined;
  await page.route('**/api/patients', (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    sent = r.request().postDataJSON();
    return r.fulfill({ status: 201, json: { id: 'companion-test', name: 'Paul Companion', gender: 'male', created_at: '2030-01-01T00:00:00.000Z' } });
  });
  await page.goto('/admin/patients');
  await page.getByRole('button', { name: 'New patient' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('textbox').first().fill('Paul Companion');
  await sheet.getByRole('button', { name: 'Male', exact: true }).click();
  await sheet.getByLabel(/^Companion/).click();
  await sheet.getByRole('button', { name: 'Add patient' }).click();
  const note = page.locator('[data-sonner-toast]').filter({ hasText: 'Paul Companion added' });
  await expect(note).toBeVisible();
  await expect(note).not.toContainText('consultation');
  expect(sent).toMatchObject({ companion: true });
  expect(sent!.consultation).toBeUndefined();
});

/** Make it mine up to its last step, on a centre told it is still the example: nothing here is saved. */
async function toLastStep(page: Page) {
  await page.route(/\/api\/settings$/, async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), demo_data: true } }));
  await page.goto('/admin/schedule');
  await page.goto('/setup/mine');
  await page.getByLabel('Centre name').fill('E2E Centre');
  await page.getByLabel('Doctors').fill('Dr E2E');
  await page.getByLabel('Therapists').fill('E2E Meera');
  for (const i of [0, 1]) await page.getByRole('button', { name: 'Woman', exact: true }).nth(i).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your rooms and therapies' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY), 'step 2 opens at its rooms').toBe(0);
  await page.getByRole('button', { name: 'Continue' }).click();
}

test('Make it mine keeps what was typed through Back and a reload, and only in this tab', async ({ page }) => {
  await toLastStep(page);
  await page.getByLabel('Patients').fill('Anna Klein');
  await page.getByRole('button', { name: 'Woman', exact: true }).click();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Your rooms and therapies' })).toBeVisible();
  await page.goForward();
  await page.reload();
  await expect(page.getByLabel('Patients')).toHaveValue('Anna Klein');
  await expect(page.getByRole('button', { name: 'Woman', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('Anna Klein');
  // Nothing kept, or nothing readable: the last step's address opens the first.
  await page.evaluate(() => sessionStorage.setItem('makeItMine', '{half'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Who works here?' })).toBeVisible();
});

test('Make it mine ends on who was not added and why, with a way to try again', async ({ page }) => {
  await toLastStep(page);
  let refuse = true;
  await page.route('**/api/settings/make-it-mine', (r) => r.fulfill({ json: { ok: true } }));
  await page.route('**/api/consultations/next*', (r) => r.fulfill({ json: { slots: [] } }));
  await page.route('**/api/patients', (r) => (r.request().method() !== 'POST' ? r.continue()
    : refuse && r.request().postDataJSON().name === 'Hans Weber' ? r.fulfill({ status: 409, json: { error: 'The server says why.' } }) : r.fulfill({ status: 201, json: { id: 'x' } })));
  await page.getByLabel('Patients').fill('Anna Klein\nHans Weber');
  for (const i of [0, 1]) await page.getByRole('button', { name: 'Woman', exact: true }).nth(i).click();
  await page.getByRole('button', { name: 'Plan tomorrow for 2 patients' }).click();
  await expect(page.getByRole('heading', { name: 'E2E Centre is ready' })).toBeVisible();
  await expect(page.getByRole('group', { name: '1 patient not added' })).toContainText('Hans Weber: The server says why.');
  await expect(page.getByRole('group', { name: '1 patient without a consultation' })).toContainText('Anna Klein');
  await expect(page.getByRole('button', { name: "Print tomorrow's sheets" })).toBeVisible();
  // The names are no longer kept, and Back does not return to the form.
  expect(await page.evaluate(() => sessionStorage.getItem('makeItMine'))).toBeNull();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'E2E Centre is ready' })).toBeVisible();
  refuse = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('2 patients arrive tomorrow.')).toBeVisible();
  await expect(page.getByText('not added')).toHaveCount(0);
});

test('Make it mine ticks what most centres give, and lists it first', async ({ page }) => {
  await toLastStep(page);
  await page.goBack();
  const list = page.getByRole('group', { name: 'Therapies you give' });
  await expect(list).toContainText(/14 of \d+ ticked/);
  const on = await list.getByRole('checkbox').evaluateAll((all) => all.map((x) => (x as HTMLInputElement).checked));
  expect(on.indexOf(false)).toBe(14);
  expect(on.lastIndexOf(true)).toBe(13);
});

test('a list where only some lines have dates gives the rest the usual stay', async ({ page }) => {
  await toLastStep(page);
  await page.getByLabel('Patients').fill('Maria F 2 Jan 2040 to 16 Jan 2040\nAnna (F)\nIda F 32/13');
  await expect(page.getByText('1 to fix')).toBeVisible();
  // The dates filled in are on the row; the one nobody could read is asked about.
  await expect(page.getByText('Woman · 2 Jan 2040 – 16 Jan 2040')).toBeVisible();
  await expect(page.getByText(/^Woman · \d+ \w+ \d{4} – \d+ \w+ \d{4}$/)).toHaveCount(2);
  await expect(page.getByText('Dates could not be read')).toHaveCount(1);
});

test('a person with no therapy ticked is said to give every one, or none if they do the morning check', async ({ page }) => {
  await page.route(/\/api\/settings$/, async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), morning_check: true } }));
  await page.goto('/admin/team');
  await page.getByRole('button', { name: /^Add a therapist/ }).click();
  const gives = page.getByRole('dialog').getByRole('group', { name: 'Therapies they give (optional)' });
  await expect(gives).toContainText('None ticked: gives every therapy.');
  await page.getByRole('switch', { name: /^Does the morning check/ }).click();
  await expect(gives).toContainText('None ticked: gives no treatments. Tick what they give.');
});
