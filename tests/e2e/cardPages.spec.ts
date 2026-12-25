import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

/** Walk of 25 Dec 2026: the row blamed the guest for the therapist's leave, and a card's second page opened scrolled past its first lines. */
test('a waiting guest is not the one on leave, one fix is one button, and a card page opens at its top', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  await page.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  // The seeded day is only read. Its first treatment is said to be waiting for someone away, in the server's own words.
  await page.route(/\/api\/day-check\?date=/, async (r) => {
    const res = await r.fetch(), day = await res.json();
    const date = new URL(r.request().url()).searchParams.get('date');
    const rows = (await (await request.get(`/api/appointments?date=${date}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { id: string; patient_id: string; status: string; start_time: string }[];
    const a = rows.filter((x) => x.status !== 'cancelled').sort((x, y) => y.start_time.localeCompare(x.start_time))[0];
    const fix = { appointment_id: a.id, staff_id: 's', room_id: null, date, start_time: a.start_time, label: 'Neha Singh, same time', cost_note: null };
    const problem = { id: 'p', kind: 'STAFF_OFF', problem_class: 'blocking', who: 'Zoya Khan — Abhyanga', start_time: a.start_time, what: 'Zoya is waiting: Ravi Gupta is not in on this day (Personal leave).', group_key: 'g', appointment_id: a.id, patient_id: a.patient_id, patient_name: 'Zoya Khan', staff_id: 's', fix, choices: [fix], no_fix_reason: null };
    await r.fulfill({ response: res, json: { ...day, problems: [problem], groups: [], plan: [fix] } });
  });
  // A room out of use moved a treatment: nobody is on leave, so no name is missing from the note.
  await page.route(/\/api\/replan\/summary/, (r) => r.fulfill({ json: [{ batch_id: 'b', staff_name: '', moved: [{ appointment_id: 'x', from: { staff_name: 'Asha Rao' }, to: { staff_name: 'Asha Rao' } }], proposed: [], unplaced: [] }] }));
  // Morning at the centre: "Something wrong?" is offered only while treatments are still ahead, so an evening run found no button.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  await page.clock.setFixedTime(new Date(`${today}T08:00:00+05:30`));
  await page.goto('/admin/schedule');
  const row = page.getByRole('button', { name: /^\d\d:\d\d.*Ravi on leave/s });
  await expect(row).toBeVisible();
  await expect(page.getByText('Zoya on leave')).toHaveCount(0);

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /need you/ }).click();
  await expect(page.getByRole('dialog').getByText('Zoya is waiting')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('1 treatment moved by the app')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make this change' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Choose what shows here/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // At large text the card scrolls, and "Something wrong?" is near its end.
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await row.click();
  await page.getByRole('dialog').getByRole('button', { name: /^Something wrong/ }).click();
  await expect(page.getByRole('dialog').getByText('Tap one: it happens straight away', { exact: false })).toBeInViewport();
});
