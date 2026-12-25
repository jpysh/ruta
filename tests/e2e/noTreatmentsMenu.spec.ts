import { test, expect } from '@playwright/test';

test('a centre with no treatments of its own has no Therapies in the menu or Search', async ({ page }) => {
  // Mocked, so no centre's setting is changed.
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), own_treatments: false } });
  });
  await page.goto('/login');
  await page.getByLabel(/email/i).fill('admin@example.com');
  await page.getByLabel(/^password/i).fill('demo1234');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /^Menu/ }).click();
  const menu = page.getByRole('dialog');
  await expect(menu.getByRole('button', { name: /^Settings/ })).toBeVisible();
  await expect(menu.getByRole('button', { name: /^Therapies/ })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: /^Search/ })).not.toContainText('treatments');
  await menu.getByRole('button', { name: /^Search/ }).click();
  await page.getByRole('searchbox').or(page.getByPlaceholder('Name or room')).first().fill('zzqx');
  await expect(page.getByText('Nothing matches “zzqx”. Try a name, a room, a class or a setting.')).toBeVisible();
});
