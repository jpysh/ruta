import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

async function signedIn(page: Page, request: APIRequestContext) {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  const headers = { Authorization: `Bearer ${token}` };
  const send = async (method: string, path: string, data?: unknown) => (await request.fetch(`/api${path}`, { method, headers, data })).json();
  const named = async (name: string) => (await send('GET', '/guest-rooms')).find((r: { name: string }) => r.name === name);
  return { send, named, room: async (name: string) => {
    const [type] = await send('GET', '/accommodations');
    await send('POST', '/guest-rooms', { name, accommodation_id: type.id, beds: 2 });
    return send('PUT', `/guest-rooms/${(await named(name)).id}`, { tags: ['quiet', 'ground floor'] });
  } };
}

// Remove took the room at the first tap, with nothing to put it back (25 Dec).
test('a removed guest room comes back from Undo, and one with days out of use asks first', async ({ page, request }) => {
  const { send, named, room } = await signedIn(page, request);
  const made = await room('Undo Hut');
  try {
    await page.goto('/admin/guestrooms');
    await page.getByRole('button', { name: /^Guest rooms\s*Names and beds/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^Undo Hut/ }).click();
    await page.getByRole('button', { name: 'Remove Undo Hut' }).click();
    const said = page.locator('[data-sonner-toast]').filter({ hasText: 'Undo Hut removed' });
    await expect(said).toBeVisible();
    expect(await named('Undo Hut')).toBeUndefined();
    await said.getByRole('button', { name: 'Undo' }).click();
    const row = page.getByRole('dialog').getByRole('button', { name: /^Undo Hut/ });
    await expect(row).toContainText('ground floor');
    const back = await named('Undo Hut');
    expect(back).toMatchObject({ ...made, id: back.id });

    await send('POST', '/timeoff', { entity_type: 'guest_room', entity_id: back.id, start_date: '2030-03-05', end_date: '2030-03-09', plan: false });
    await row.click();
    await page.getByRole('button', { name: 'Remove Undo Hut' }).click();
    await expect(page.getByText('The days it is marked out of use go with it.', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    expect((await named('Undo Hut')).id).toBe(back.id);
  } finally { const left = await named('Undo Hut'); if (left) await send('DELETE', `/guest-rooms/${left.id}`); }
});

// A room out of use was a dead row, and "every room is taken" said nothing of the nights that were free (25 Dec).
test('a room out of use opens its entry, and a full stay names the rooms free for part of it', async ({ page, request }) => {
  const { send, room } = await signedIn(page, request);
  const made = await room('Outage Hut');
  try {
    await send('POST', '/timeoff', { entity_type: 'guest_room', entity_id: made.id, start_date: '2025-01-01', end_date: '2030-12-31', description: 'Roof leaks', plan: false });
    const read = page.waitForResponse('**/api/timeoff');
    await page.goto('/admin/guestrooms');
    await read;
    await page.getByRole('button', { name: /^Outage Hut/ }).click();
    await expect(page.getByLabel('Reason (optional)')).toHaveValue('Roof leaks');

    // Every room taken from the fifth night, as the server says it.
    await page.route('**/api/guest-rooms/free?from=2031-03-04*', async (r) => {
      const rooms = await (await r.fetch()).json();
      await r.fulfill({ json: rooms.map((x: { name: string }) => ({ ...x, free: false, out: null, held: null, full_on: { date: x.name === 'Outage Hut' ? '2031-03-08' : '2031-03-04', names: ['A guest'] } })) });
    });
    await page.goto('/admin/guestrooms');
    await page.getByLabel('Arriving').fill('2031-03-04');
    await page.getByLabel('Leaving').fill('2031-03-18');
    await page.getByRole('button', { name: /^Outage Hut.*4 of 14 nights/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  } finally { await send('DELETE', `/guest-rooms/${made.id}`); }
});

// One line showed half a meal (25 Dec).
test('a long meal is read whole in the box it is typed in', async ({ page, request }) => {
  await signedIn(page, request);
  await page.goto('/admin/patients');
  await page.getByRole('button', { name: / · leaves / }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /^Diet/ }).click();
  await page.getByRole('button', { name: 'Change meals for some days' }).click();
  const box = page.getByRole('dialog').last().getByLabel('Breakfast');
  await box.fill('Rice gruel with ginger and cumin, two stewed apples, a cup of warm coriander water, no milk and no salt until the doctor says so');
  expect(await box.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1)).toBe(true);
});
