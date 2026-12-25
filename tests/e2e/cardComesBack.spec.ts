import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { centreDay } from './centre';

test.use({ viewport: { width: 375, height: 812 } });

/** Walk of 25 Dec 2026: two saves started from a guest's card ended on the list, and typed meals could be lost. */
async function guest(page: Page, request: APIRequestContext, name: string, extra: object = {}) {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  const made = await (await request.post('/api/patients', { headers, data: { name, gender: 'female', stay: { start_date: centreDay(0), end_date: centreDay(6) }, ...extra } })).json();
  const open = async () => {
    await page.goto('/admin/patients');
    await page.getByRole('button', { name: 'Search patients' }).first().click();
    await page.getByRole('textbox').first().fill(name);
    await page.getByRole('button', { name: new RegExp(`^${name}`) }).first().click();
  };
  const remove = () => request.post(`/api/patients/${made.id}/remove`, { headers, data: {} });
  return { open, remove };
}
const top = (page: Page) => page.getByRole('dialog').last();

test("saving a detail Form C lacks comes back to Form C on the guest's card @smoke", async ({ page, request }) => {
  const g = await guest(page, request, 'Formc Comesback', { country: 'Germany' });
  try {
    await g.open();
    await top(page).getByRole('button', { name: /^Form C/ }).click();
    await top(page).getByRole('button', { name: /^Visa number/ }).click();
    await top(page).getByLabel('Visa number (optional)').fill('V1234567');
    await top(page).getByRole('button', { name: /^Save Formc/ }).click();
    await expect(top(page).getByRole('button', { name: /^Visa number.*V1234567/s })).toBeVisible();
  } finally { await g.remove(); }
});

test("saving meals for some days comes back to the guest's card @smoke", async ({ page, request }) => {
  const g = await guest(page, request, 'Meals Comesback');
  try {
    await g.open();
    await top(page).getByRole('button', { name: /^Diet/ }).click();
    await top(page).getByRole('button', { name: 'Change meals for some days' }).click();
    await top(page).getByLabel('Breakfast').fill('Rice gruel');
    await top(page).getByRole('button', { name: 'Save the meals' }).click();
    await expect(top(page).getByRole('button', { name: /^Dates/ })).toBeVisible();
  } finally { await g.remove(); }
});

test('meals that could not be read are not typed over or saved @smoke', async ({ page, request }) => {
  const g = await guest(page, request, 'Unread Meals');
  try {
    let lost = true;
    await page.route(/\/api\/dietplans\?/, (r) => (lost ? r.fulfill({ status: 500, json: {} }) : r.continue()));
    await g.open();
    await top(page).getByRole('button', { name: /^Diet/ }).click();
    await top(page).getByRole('button', { name: 'Change meals for some days' }).click();
    await expect(top(page).getByRole('button', { name: 'Save the meals' })).toBeDisabled();
    await expect(top(page).getByLabel('Breakfast')).toBeDisabled();
    lost = false;
    await top(page).getByRole('button', { name: 'Try again' }).click();
    await expect(top(page).getByRole('button', { name: 'Save the meals' })).toBeEnabled();
  } finally { await g.remove(); }
});
