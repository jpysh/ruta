import { test, expect } from '@playwright/test';

/**
 * A 14 day stay from the patient's card (#1428): Plan next week, Whole stay, a
 * starter, Book all. Undo takes back every treatment and the diet.
 */
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + n * 86400000));

test('a whole stay is booked from a starter in four taps, and one Undo takes it all back', async ({ page, request }) => {
  test.setTimeout(90000);
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  await page.setViewportSize({ width: 375, height: 812 });
  const made = await (await request.post('/api/patients', { headers, data: { name: 'Stayplan Browser', gender: 'female', stay: { start_date: day(0), end_date: day(14) } } })).json();
  const booked = async () => ((await (await request.get(`/api/appointments?patient_id=${made.id}`, { headers })).json()) as unknown[]).length;
  const diet = async () => JSON.stringify((await (await request.get(`/api/patients/${made.id}/diet?date=${day(1)}`, { headers })).json()).entries);
  try {
    const dietBefore = await diet();
    const before = await booked();
    await page.goto('/admin/patients');
    await page.getByRole('button', { name: /^Stayplan Browser/ }).first().click();
    const sheet = page.getByRole('dialog').last();
    await sheet.getByRole('button', { name: 'Plan next week' }).click();
    await sheet.getByRole('button', { name: 'Whole stay', exact: true }).click();
    await sheet.getByRole('button', { name: /^Gentle detox, 13 days/ }).click();
    await expect(sheet.getByRole('combobox', { name: 'Diet' })).not.toHaveValue('');
    const all = sheet.getByRole('button', { name: /^Book all \d+/ });
    let said = await all.innerText();
    await all.click();
    // A full seeded day is named with its reason, and the rest is one tap more.
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: /^Booked \d+ treatments/ });
    const others = sheet.getByRole('button', { name: /^Book the other \d+/ });
    await expect(toast.or(others)).toBeVisible({ timeout: 15000 });
    if (await others.isVisible()) { await expect(sheet.getByText(/^Nothing is booked yet/)).toBeVisible(); said = await others.innerText(); await others.click(); }
    await expect(toast).toContainText('on General sattvic plan', { timeout: 15000 });
    // The button's number is the toast's (#1418): the review is counted in both.
    await expect(toast).toContainText(`Booked ${said.match(/\d+/)![0]} treatments`);
    expect(await booked()).toBeGreaterThan(before + 15);
    expect(await diet()).not.toBe(dietBefore);
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(booked, { timeout: 15000 }).toBe(before);
    expect(await diet()).toBe(dietBefore);
  } finally {
    await request.delete(`/api/patients/${made.id}`, { headers });
  }
});
