import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

/** #1426: many patients at once, from a pasted message or an Excel file. Made-up people, far ahead, taken away again by the app's own Undo. */
test.use({ viewport: { width: 375, height: 812 } });
const ADMIN = { email: 'admin@example.com', password: 'demo1234' };

async function openMany(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByLabel('Password').press('Enter');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Patients/ }).click();
  await page.getByRole('button', { name: 'New patient', exact: true }).click();
  await page.getByRole('button', { name: /^Many at once/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Many patients at once' });
  await expect(sheet).toBeVisible();
  return sheet;
}
const left = async (page: Page) => {
  const { token } = await (await page.request.post('/api/auth/login', { data: ADMIN })).json();
  const all = (await (await page.request.get('/api/patients', { headers: { Authorization: `Bearer ${token}` } })).json()) as { name: string }[];
  return all.filter((p) => p.name.startsWith('E2E ')).map((p) => p.name).sort();
};

test('a pasted message becomes rows; a refused one stays to try again, and one Undo takes back the batch', async ({ page }) => {
  const sheet = await openMany(page);
  const long = 'E2E Venkatanarasimharajuvaripeta Lakshminarayanan Subrahmanyam Chidambaram';
  await sheet.getByLabel('Message or list').fill(`E2E Maria Lopez F 2 Jan 2040 to 16 Jan 2040 +34 612 345 678\n${long} M 3/1/2040 9/1/2040`);
  await expect(sheet.getByText('Woman · 2 Jan 2040 – 16 Jan 2040 · +34 612 345 678')).toBeVisible();
  // The long name wraps inside the phone's width (#1426).
  const box = (await sheet.getByText(long, { exact: true }).boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  expect(await sheet.evaluate((el) => [...el.querySelectorAll('div')].some((d) => d.scrollWidth > d.clientWidth + 1 && getComputedStyle(d).overflowX !== 'visible'))).toBe(false);
  // The server refuses the second one once.
  let refuse = true;
  await page.route('**/api/patients', (route) => {
    if (route.request().method() !== 'POST' || !refuse || !route.request().postData()?.includes('Venkata')) return route.continue();
    refuse = false;
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ message: 'No room is free.' }) });
  });
  await sheet.getByRole('button', { name: 'Add 2 patients' }).click();
  await expect(sheet.getByText('1 of 2 added. This one was not: No room is free.')).toBeVisible();
  await expect(sheet.getByText('E2E Maria Lopez', { exact: true })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Add 1 patient', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: '2 patients added' });
  expect(await left(page)).toEqual(['E2E Maria Lopez', long]);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => left(page)).toEqual([]);
});

test('an Excel file is read: its title skipped, its dates as days, and a row without a gender is red until fixed or left out', async ({ page }) => {
  const sheet = await openMany(page);
  await sheet.getByLabel('Choose a photo or file').setInputFiles('tests/e2e/fixtures/guests.xlsx');
  await expect(sheet.getByText('Woman · 18 Jan 2040 – 1 Feb 2040 · 4915123456789')).toBeVisible();
  await expect(sheet.getByText('Man · 20 Jan 2040 – 30 Jan 2040 · +91 98100 00001')).toBeVisible();
  await expect(sheet.getByText('Guest list January')).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Fix the rows in red first' })).toBeDisabled();
  // The red row comes first, in sight on a phone; the others keep the file's order.
  const names = () => sheet.getByRole('button', { name: /^(Change|Done) / }).evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')!.replace(/^\w+ /, '')));
  const [red, ...good] = await names();
  expect(good).toHaveLength(2);
  await expect(sheet.getByRole('button', { name: 'Leave out' })).toBeInViewport();
  // A row made red by a change, and one put right, both stay where they are.
  await sheet.getByRole('button', { name: `Change ${good[1]}` }).click();
  const leaving = sheet.getByLabel(`${good[1]} leaving`), was = await leaving.inputValue();
  await leaving.fill('2040-01-01');
  await expect(sheet.getByText('2 to fix')).toBeVisible();
  expect(await names()).toEqual([red, ...good]);
  await leaving.fill(was);
  await expect(sheet.getByText('1 to fix')).toBeVisible();
  await sheet.getByRole('button', { name: `Done ${good[1]}` }).click();
  await sheet.getByRole('button', { name: 'Leave out' }).click();
  await expect(sheet.getByRole('button', { name: 'Add 2 patients' })).toBeEnabled();
  // A stray tap keeps the list; Discard ends it.
  await page.mouse.click(180, 20);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'New patient', exact: true }).click();
  await page.getByRole('button', { name: /^Many at once/ }).click();
  await expect(sheet.getByText('E2E Ida Berg')).toBeVisible();
  await sheet.getByRole('button', { name: 'Discard' }).click();
  await expect(sheet.getByText('E2E Ida Berg')).toHaveCount(0);
  expect(await left(page)).toEqual([]);
});

test('a passport photo fills the form, turned any way, and nothing is saved until Add; a photo of a list becomes rows', async ({ page }) => {
  // Four pictures are read, one of them eight times over: more than 30 s on a busy machine.
  test.slow();
  const many = await openMany(page);
  await many.getByLabel('Choose a photo or file').setInputFiles('server/src/tests/pictures/list.jpg');
  for (const name of ['Anna Kurz', 'Om Prakash', 'Grace Okafor', 'Jose Lopez']) await expect(many.getByText(name, { exact: true })).toBeVisible({ timeout: 20000 });
  await many.getByRole('button', { name: 'Discard' }).click();
  await many.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: 'New patient', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'New patient' });
  // Held on its side: the picture is turned in the page, as a phone's would be.
  const side = await page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64}`).catch(() => new Response(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))))).blob());
    const c = document.createElement('canvas'); c.width = bmp.height; c.height = bmp.width;
    const g = c.getContext('2d')!; g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(bmp, 0, 0);
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, readFileSync('server/src/tests/pictures/passport.jpg').toString('base64'));
  await sheet.getByLabel('Choose a photo', { exact: true }).setInputFiles({ name: 'side.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(side, 'base64') });
  await expect(sheet.getByText(/Passport L898902C3 · born 12 Aug 1974 · valid until 15 Apr 2032/)).toBeVisible({ timeout: 30000 });
  await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Anna Maria Eriksson');
  await expect(sheet.getByRole('button', { name: 'Female', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByRole('button', { name: 'Add patient' })).toBeEnabled();
  await sheet.getByRole('textbox', { name: 'Name', exact: true }).fill('E2E Anna Eriksson');
  await sheet.getByRole('button', { name: 'Add patient' }).click();
  await expect(page.getByText(/E2E Anna Eriksson added/)).toBeVisible();
  const { token } = await (await page.request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const made = ((await (await page.request.get('/api/patients', { headers })).json()) as { id: string; name: string; id_number: string; passport_valid_until: string }[]).find((p) => p.name === 'E2E Anna Eriksson')!;
  try {
    expect([made.id_number, made.passport_valid_until]).toEqual(['L898902C3', '2032-04-15']);
    expect((await page.request.get(`/api/patients/${made.id}/passport-photo`, { headers })).headers()['content-type']).toBe('image/jpeg');
  } finally { await page.request.delete(`/api/patients/${made.id}`, { headers }); }

  // A picture that is no passport says so, and leaves the form ready to type.
  await page.getByRole('button', { name: 'New patient', exact: true }).click();
  await sheet.getByLabel('Choose a photo', { exact: true }).setInputFiles('server/src/tests/pictures/list.jpg');
  await expect(sheet.getByText(/It could not be read/)).toBeVisible({ timeout: 30000 });
  await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('');
});
