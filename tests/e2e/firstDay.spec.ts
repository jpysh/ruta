import { test, expect } from '@playwright/test';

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
