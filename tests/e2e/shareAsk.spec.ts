import { test, expect } from '@playwright/test';
import { centreDay } from './centre';

/** A guest still coming is asked for their details in the message that carries their link. */
test('the WhatsApp text asks a coming guest for their details', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const name = `Share Ask ${Date.now()}`;
  const guest = await (await request.post('/api/patients', { headers, data: { name, gender: 'female' } })).json();
  await request.post(`/api/patients/${guest.id}/stays`, { headers, data: { start_date: centreDay(5), end_date: centreDay(9) } });
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  try {
    await page.goto('/admin/patients');
    await page.getByRole('button', { name: /search/i }).first().click();
    await page.getByRole('textbox').first().fill(name);
    await page.getByText('Not in house').first().click();
    await page.getByText('Send for their details').click();
    await expect(page.getByRole('link', { name: /Send on WhatsApp/ })).toHaveAttribute('href', /please%20add%20your%20details/);
  } finally {
    await request.delete(`/api/patients/${guest.id}`, { headers });
  }
});
