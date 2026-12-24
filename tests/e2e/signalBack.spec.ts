import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

/** Poor signal must not empty a form, or make an unread day look like an empty one. */
test.beforeEach(async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  await page.goto('/admin/schedule');
  await expect(page.locator('[data-appt]').first()).toBeVisible();
});

test('the signal coming back keeps a half-filled booking', async ({ page, context }) => {
  await page.getByRole('button', { name: 'Book a treatment' }).click();
  const field = page.getByRole('dialog').getByRole('textbox', { name: 'Search patients' });
  await field.fill('half typed');
  await context.setOffline(true);
  await page.waitForTimeout(500);
  const health = page.waitForResponse(/\/api\/health/);
  await context.setOffline(false);
  await health;
  await page.waitForTimeout(1500);
  await expect(field).toHaveValue('half typed');
});

test('with no signal an unread day, search and the patient list say so, not that they are empty', async ({ page, context }) => {
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Book a treatment' }).click();
  await expect(page.getByRole('dialog').getByText(/No signal/)).toBeVisible();
  await expect(page.getByText('No one is staying')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Change day/ }).click();
  await page.getByRole('dialog').locator('input[type=date]').fill('2030-03-13');
  await expect(page.getByText(/this day is not loaded/)).toBeVisible();
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Search/ }).click();
  await page.getByRole('textbox', { name: 'Search' }).fill('Meera');
  await expect(page.getByText(/Search needs a connection/)).toBeVisible();
});
