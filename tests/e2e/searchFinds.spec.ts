import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

// Search knew only patients and bookings: a therapist's name brought everyone but them, a class or a setting nothing (25 Dec).
test('Search finds a therapist with today said, a class, a diet plan and a setting, and each opens', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  await page.goto('/admin/schedule');
  const search = async (word: string) => {
    if (!(await page.getByPlaceholder('Name, therapy or room').count())) { await page.getByRole('button', { name: 'Menu', exact: true }).click(); await page.getByRole('dialog').getByRole('button', { name: /^Search/ }).click(); }
    await page.getByPlaceholder('Name, therapy or room').fill(word);
  };
  await search('Raj');
  const raj = page.getByRole('button', { name: /^Raj Das.*Therapist · Today: (\d\d:\d\d–\d\d:\d\d|On leave|Day off)/s });
  await expect(raj).toBeVisible();
  await raj.click();
  await expect(page.getByRole('dialog', { name: 'Raj Das' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await search('evening yo');
  await page.getByRole('button', { name: /^Evening Yoga.*Daily · Neha Singh/s }).click();
  await expect(page.getByRole('dialog').getByLabel('Name')).toHaveValue('Evening Yoga');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await search('sattvic');
  await expect(page.getByRole('button', { name: /General sattvic plan.*Diet plan/s })).toBeVisible();
  await search('holiday');
  await page.getByRole('button', { name: /^Centre closed days/ }).click();
  await expect(page.getByRole('dialog', { name: 'Centre closed days' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await search('logo');
  await page.getByRole('button', { name: /^Centre details/ }).click();
  await expect(page.getByRole('dialog', { name: 'Centre details' }).getByLabel('Centre name')).toBeVisible();
});
