import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

// The patient's own face (#1429): initials until there is one, both ways to add it, and a removal that Undo takes back.
test("a patient's face is chosen, shown on the card, removed and put back", async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const made = await (await request.post('/api/patients', { headers, data: { name: 'E2E Face Lopez', gender: 'female', stay: { start_date: today, end_date: today } } })).json();
  try {
    await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
    await page.goto('/admin/patients');
    await page.getByRole('button', { name: /^E2E Face Lopez/ }).click();
    const add = page.getByRole('button', { name: 'Add a photo of E2E Face Lopez' });
    await expect(add).toHaveText('EL');
    await add.click();
    const sheet = page.getByRole('dialog').last();
    await expect(sheet.getByRole('button', { name: 'Take a photo' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Choose a photo' })).toBeVisible();
    await sheet.getByLabel('Choose a photo', { exact: true }).setInputFiles('server/src/tests/pictures/passport.jpg');
    const large = sheet.getByRole('img', { name: 'Photo of E2E Face Lopez' });
    await expect(large).toBeVisible();
    expect(await large.evaluate((i: HTMLImageElement) => [i.naturalWidth === i.naturalHeight, i.naturalWidth <= 640])).toEqual([true, true]);
    await sheet.getByRole('button', { name: 'Remove it' }).click();
    await expect(add).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: 'Photo of E2E Face Lopez', exact: true }).locator('img')).toBeVisible();
  } finally {
    await request.delete(`/api/patients/${made.id}`, { headers });
  }
});
