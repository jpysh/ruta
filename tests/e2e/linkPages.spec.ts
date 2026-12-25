import { test, expect } from '@playwright/test';
import { centreDay } from './centre';

/** #950: a forwarded link opens on its day with the week in reach, a dead one names the centre, and nothing is reported by a stray tap. */
test.use({ viewport: { width: 360, height: 640 } });

test('guest link: ?date= is honoured, the week is one tap, the details form takes a date field', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  // Someone here past today: a past guest's link lapses, and one leaving today is no longer asked for details (#549).
  const today = centreDay();
  const patient = (await (await request.get(`/api/patients?resident_on=${today}`, { headers })).json()).find((p: { Stays: { end_date: string }[] }) => p.Stays.some((s) => s.end_date.slice(0, 10) > today));
  const { token: link } = await (await request.post(`/api/patients/${patient.id}/link`, { headers })).json();
  await page.goto(`/l/${link}?date=2030-03-04`);
  await expect(page.getByText('Mon 4 Mar')).toBeVisible();
  await page.getByRole('group', { name: 'Week' }).getByRole('button', { name: /Thu 7 Mar/ }).click();
  await expect(page.getByText('Thu 7 Mar', { exact: true })).toBeVisible();
  await page.getByText('Your details').first().click();
  await expect(page.locator('input[type=date]')).toHaveCount(1);
});

test('therapist link: SOS stays in reach, and a row alone sends nothing', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const staff = (await (await request.get('/api/staff', { headers })).json()).find((s: { role: string; is_active: boolean }) => s.role === 'therapist' && s.is_active);
  const { token: link } = await (await request.post(`/api/staff/${staff.id}/link`, { headers })).json();
  const sent: string[] = [];
  await page.route('**/issues', (r) => { sent.push(r.request().url()); return r.continue(); });
  await page.goto(`/l/${link}?date=2030-03-04`);
  const sos = page.getByRole('button', { name: 'Raise an issue or SOS' });
  await expect(sos).toBeInViewport();
  await sos.click();
  await page.getByText('A note for the admin').click();
  await expect(page.getByRole('button', { name: 'Type your note first' })).toBeDisabled();
  expect(sent).toHaveLength(0);
  await page.getByLabel('A few words (optional)').fill('Tap is stuck');
  await page.getByRole('button', { name: 'Send to the centre' }).click();
  await expect.poll(() => sent.length).toBe(1);
});

test('a dead link names the centre', async ({ page }) => {
  await page.goto('/l/nothingnothingnothingnothing');
  await expect(page.getByText('This link is no longer valid')).toBeVisible();
  await expect(page.getByRole('heading')).not.toHaveText('');
});

test('an open page reads itself again on coming back: a moved treatment says so, and no signal is not a dead link', async ({ page }) => {
  const day = (start_time: string) => ({
    who: { kind: 'patient', name: 'Asha' }, centre: 'Centre', date: '2030-03-04', today: '2030-03-04', now: '08:00', arrives: null,
    items: [{ id: 'a', start_time, duration_minutes: 60, status: 'confirmed', therapy: 'Abhyanga', description: null, room: 'Ganesha', with: ['Lata'] }],
  });
  let answer: ReturnType<typeof day> | null = day('10:00');
  await page.route('**/api/public/link/**', (r) => (answer ? r.fulfill({ json: answer }) : r.abort()));
  await page.clock.install();
  await page.goto('/l/anylinkanylinkanylinkany');
  await expect(page.getByText('in Ganesha · with Lata')).toBeVisible();
  const back = async () => { await page.clock.fastForward(6000); await page.evaluate(() => window.dispatchEvent(new Event('focus'))); };
  answer = day('11:30');
  await back();
  await expect(page.getByText('Moved, it was 10:00')).toBeVisible();
  answer = null;
  await back();
  await expect(page.getByText('11:30–12:30 · Abhyanga')).toBeVisible();
  await expect(page.getByText('no longer valid')).toHaveCount(0);
});

test('how to come to a treatment is said above the treatments, what to do after below them', async ({ page }) => {
  await page.route('**/api/public/link/**', (r) => r.fulfill({ json: {
    who: { kind: 'patient', name: 'Asha' }, centre: 'Centre', date: '2030-03-04', today: '2030-03-04', now: '08:00', arrives: null,
    advice: { before: 'Come 10 minutes early.', after: 'Rest for an hour.' },
    items: [{ id: 'a', start_time: '10:00', duration_minutes: 60, status: 'confirmed', therapy: 'Abhyanga', description: null, room: 'Ganesha', with: ['Lata'] }],
  } }));
  await page.goto('/l/anylinkanylinkanylinkany');
  const y = async (words: string) => (await page.getByText(words).first().boundingBox())!.y;
  await expect(page.getByText('Rest for an hour.')).toBeVisible();
  const [before, treatment, after] = [await y('Come 10 minutes early.'), await y('in Ganesha · with Lata'), await y('Rest for an hour.')];
  expect(before).toBeLessThan(treatment);
  expect(treatment).toBeLessThan(after);
});

test('therapist link: the treatment now stands open, the rest are a row each, and an opened one stays open', async ({ page }) => {
  const item = (id: string, start_time: string, more = {}) => ({ id, start_time, duration_minutes: 60, status: 'confirmed', therapy: `Therapy ${id}`, description: null, room: 'Ganesha', with: [], patient: `Guest ${id}`, products: [`Oil ${id}`], checklist: [{ text: 'Room prepared', required: false, done: false }], done: null, ...more });
  const day = { who: { kind: 'therapist', name: 'Lata' }, centre: 'Centre', date: '2030-03-04', today: '2030-03-04', now: '12:15',
    items: [item('a', '09:00'), item('b', '10:00', { status: 'no_show' }), item('c', '11:00'), item('d', '12:00'), item('e', '14:00', { told: [{ kind: 'unwell', by: 'Priya', at: '10:05', yesterday: false, note: 'Dizzy' }] })] };
  await page.route('**/api/public/link/**', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: day }) : r.fulfill({ json: {} })));
  await page.clock.install();
  await page.goto('/l/anylinkanylinkanylinkany');
  // Now (d), and the last one over but not ticked (c).
  await expect(page.getByRole('checkbox', { name: 'Done' })).toHaveCount(2);
  await expect(page.getByRole('button', { name: /^09:00.*Not ticked as done/s })).toBeVisible();
  await expect(page.getByRole('button', { name: /^10:00.*Didn't come/s })).toBeVisible();
  // Folded, it still says what the next pair of hands must know.
  await expect(page.getByRole('button', { name: /^14:00.*Unwell today, said by Priya at 10:05 · Dizzy/s })).toBeVisible();
  await page.getByRole('button', { name: /^14:00.*Guest e.*Oil e/s }).click();
  await expect(page.getByRole('checkbox', { name: 'Done' })).toHaveCount(3);
  // Two hours on and read again: what stood open is not folded under the hands of whoever is typing in it.
  day.now = '14:15';
  await page.clock.fastForward(6000); await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('checkbox', { name: 'Done' })).toHaveCount(3);
  await page.getByRole('checkbox', { name: 'Done' }).last().click();
  await expect(page.getByRole('button', { name: /^14:00.*Done/s })).toBeVisible();
});

test('doctor link: the plan is read before "Seen, no change", and the admin is told of an unwell guest from the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const plan = 'Kati Vasti for 5 days; no oil in lunch.';
  const row = { patient_id: '7b0e4f0e-3f0c-4a53-9c63-0d7a5f0e1a11', name: 'Asha', day: 3, days: 7, due: false, seen: null, booked: null, last: null, plan, booked_plan: null, unwell: null, choices: null, facts: { about: ['Food limits: No dairy'], readings: [], treatments: '', diet: null } };
  let sent: unknown = null;
  await page.route('**/api/public/link/**', (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith('/issues')) { sent = r.request().postDataJSON(); return r.fulfill({ status: 201, json: { ok: true } }); }
    if (path.endsWith('/round')) return r.fulfill({ json: [row] });
    if (path.endsWith('/discharges')) return r.fulfill({ json: [] });
    return r.fulfill({ json: { who: { kind: 'doctor', name: 'Dr Rao' }, centre: 'Centre', date: '2030-03-04', today: '2030-03-04', now: '08:00', items: [] } });
  });
  await page.goto('/l/anylinkanylinkanylinkany');
  await expect(page.getByText(`Plan: ${plan}`)).toBeVisible();
  await page.getByRole('button', { name: /^Asha/ }).click();
  await expect(page.getByText('Plan now')).toBeInViewport();
  await expect(page.getByText('Food limits: No dairy')).toBeInViewport();
  await page.getByRole('button', { name: 'Tell the admin: Guest unwell' }).click();
  await page.getByLabel('A few words (optional)').fill('Dizzy');
  await page.getByRole('button', { name: 'Send to the centre' }).click();
  await expect.poll(() => sent).toEqual({ kind: 'unwell', note: 'Dizzy', patient_id: row.patient_id });
});

test('doctor link: a row says the guest room, and the round is read again on coming back to the page', async ({ page }) => {
  const row = (name: string, room: string) => ({ patient_id: name, name, room, day: 3, days: 7, due: false, seen: null, booked: null, last: null, plan: null, booked_plan: null, unwell: null, choices: null });
  let round: ReturnType<typeof row>[] | null = [row('Asha', 'Room 4')];
  await page.route('**/api/public/link/**', (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith('/round')) return round ? r.fulfill({ json: round }) : r.abort();
    if (path.endsWith('/discharges')) return r.fulfill({ json: [] });
    return r.fulfill({ json: { who: { kind: 'doctor', name: 'Dr Rao' }, centre: 'Centre', date: '2030-03-04', today: '2030-03-04', now: '08:00', items: [] } });
  });
  await page.clock.install();
  await page.goto('/l/anylinkanylinkanylinkany');
  await expect(page.getByText('Room 4 · Day 3 of 7')).toBeVisible();
  const back = async () => { await page.clock.fastForward(6000); await page.evaluate(() => window.dispatchEvent(new Event('focus'))); };
  round = [row('Asha', 'Room 4'), row('Bina', '5')];
  await back();
  await expect(page.getByText('Room 5 · Day 3 of 7')).toBeVisible();
  // No signal: the list stays.
  round = null;
  const failed = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/round'));
  await back(); await failed;
  await expect(page.getByText('Room 5 · Day 3 of 7')).toBeVisible();
  await expect(page.getByText('could not be read')).toHaveCount(0);
});

test('doctor link: a summary still to write is one row above the round, and goes when none is', async ({ page }) => {
  let waiting = [{ stay_id: 's', name: 'Asha', to: '2030-03-05', saved: false, final: false }, { stay_id: 't', name: 'Ravi', to: '2030-03-07', saved: false, final: false }];
  await page.route('**/api/public/link/**', (r) => {
    const url = r.request().url();
    return r.fulfill({ json: url.endsWith('/discharges') ? waiting : url.endsWith('/round') ? [] : { who: { kind: 'doctor', name: 'Dr Rao' }, centre: 'Centre', date: '2030-03-04', today: '2030-03-04', now: '08:00', arrives: null, items: [] } });
  });
  await page.goto('/l/anylinkanylinkanylinkany');
  const jump = page.getByRole('button', { name: /1 discharge summary to write/ });
  await expect(jump).toBeInViewport();
  await jump.click();
  await expect(page.getByRole('region', { name: 'Discharge summaries' })).toBeInViewport();
  waiting = [{ ...waiting[0], saved: true }];
  await page.reload();
  await expect(page.getByText('Nobody in house today.')).toBeVisible();
  await expect(jump).toHaveCount(0);
});

/** A guest's page on the day they leave, after closing tomorrow's day: the server's answer is made up, so no clock is read. */
const leavingDay = (phone: string | null) => ({
  who: { kind: 'patient', name: 'Asha' }, centre: 'Centre', date: '2030-03-04', today: '2030-03-04', now: '08:00', arrives: null,
  phone, leaving: '2030-03-04', feedback: { given: null },
  meals: [{ meal: 'Dinner', text: 'Soup' }, { meal: 'Snacks', text: 'Fruit' }],
  items: [{ id: 'a', start_time: '10:00', duration_minutes: 60, status: 'confirmed', therapy: 'Abhyanga', description: null, room: 'Ganesha', with: ['Lata'] }],
});

test('a guest can ring from their link, is asked about the stay above the day, and reads when they leave and what they eat next', async ({ page }) => {
  let answer: Record<string, unknown> = leavingDay('+91 5966 000000');
  await page.route('**/api/public/link/**', (r) => r.fulfill({ json: answer }));
  await page.goto('/l/anylinkanylinkanylinkany');
  await expect(page.getByRole('link', { name: 'Feeling unwell? Call the centre' })).toHaveAttribute('href', 'tel:+915966000000');
  const y = async (words: string) => (await page.getByText(words, { exact: true }).first().boundingBox())!.y;
  expect(await y('How was your stay?')).toBeLessThan(await y('in Ganesha · with Lata'));
  await expect(page.getByText('You leave today')).toBeVisible();
  expect(await y('Snacks')).toBeLessThan(await y('Dinner'));
  // After closing the page stands on tomorrow: leaving is still said by the centre's today. No phone saved: words.
  answer = { ...leavingDay(null), date: '2030-03-05', now: '21:00', leaving: '2030-03-05', feedback: null, meals: [], items: [] };
  await page.reload();
  await expect(page.getByText('You leave tomorrow')).toBeVisible();
  await expect(page.getByText('Feeling unwell? Tell the nearest member of staff, or reception.')).toBeVisible();
});
