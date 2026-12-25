import { test, expect } from '@playwright/test';

/** 25 Dec 2026: at 200% text the stay's night chips read "+…", "+…", "+…". */
test('the night chips are read whole at large text @smoke', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/admin/patients');
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await page.getByRole('button', { name: 'New patient', exact: true }).click();
  const chip = page.getByRole('dialog').last().getByRole('button', { name: '14', exact: true });
  await chip.scrollIntoViewIfNeeded();
  expect(await chip.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
});
