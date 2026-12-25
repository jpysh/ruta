import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { TZ, centreDay, centreTime } from './centre';

/**
 * The paths a centre cannot work without: signing in, reaching every tab, and
 * printing the day sheet. Needs a running install with the demo data.
 */
const ADMIN = { email: 'admin@example.com', password: 'demo1234' };

async function signIn(page: Page, password = ADMIN.password) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(password);
  // Enter, not a click: that is how people sign in.
  await page.getByLabel('Password').press('Enter');
}

/** A fresh install sends the admin through the setup wizard once. */
async function passSetupIfShown(page: Page) {
  await page.waitForURL(/\/(setup|admin)/);
  if (!page.url().includes('/setup')) return;
  await page.getByLabel('Centre name').fill('Test Centre');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Finish' }).click();
  await page.waitForURL(/\/admin/);
}

// Tabs keep the last panel mounted while switching, so ask for the open one.
const activePanel = (page: Page) => page.locator('[role=tabpanel][data-state=active]');

/** Puts a day on screen from the bottom bar's day button. */
async function showDay(page: Page, day: string) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Change day/ }).click();
  await page.getByRole('dialog').locator('input[type=date]').fill(day);
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Screens are reached from the bottom bar's menu (#66). A tap while the last screen is still loading can be lost, so retry. */
async function openTab(page: Page, name: string) {
  // The editors for the lists open from Team, not the menu (#137).
  const fromTeam: Record<string, RegExp> = { Therapies: /^Therapies/, Events: /^Classes and events/ };
  if (fromTeam[name]) {
    await openTab(page, 'Staff');
    await activePanel(page).getByRole('button', { name: fromTeam[name] }).click();
    return;
  }
  await expect(async () => {
    const dialog = page.getByRole('dialog');
    const target = dialog.getByRole('button', { name: new RegExp(`^${name}\\b`) });
    // Some other sheet still open or closing (the last screen's editor): close it, so the menu is the one in view.
    if (await dialog.count() > 0 && await target.count() === 0) { await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0, { timeout: 2000 }); }
    if (await dialog.count() === 0) await page.getByRole('button', { name: 'Menu', exact: true }).click();
    // The menu has no "Back to the day" while the day is on screen: closing it is the same thing.
    if (name === 'Back to the day' && await target.count() === 0 && await page.getByRole('dialog').getByText(/^Go to$/i).count() > 0) { await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0, { timeout: 2000 }); return; }
    await target.click({ timeout: 1000 });
    await expect(dialog).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 15000 });
}

test('wrong password stays on the login page', async ({ page }) => {
  await signIn(page, 'not-the-password');
  await expect(page.getByRole('alert')).toContainText('do not match');
  await expect(page).toHaveURL(/\/login/);
});

test('signed-out visit to a tab goes to login', async ({ page }) => {
  await page.goto('/admin/patients');
  await expect(page).toHaveURL(/\/login/);
});

test('@smoke admin signs in with Enter and every tab shows its content', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  for (const [tab, text] of <[string, string | RegExp][]>[
    ['Staff', 'Therapists'],
    ['Rooms', ' rooms'],
    ['Therapies', 'Therapies'],
    ['Diet plans', 'Plans'],
    ['Availability', 'Centre closed days'],
    ['Events', 'Classes and events'],
    ['Patients', 'in house'],
    ['Settings', 'Centre details'],
    // The day the app opens on may be one of the centre's closed days (Dussehra, 20 Oct 2026).
    ['Back to the day', /treatments|Closed: /],
  ]) {
    await openTab(page, tab);
    await expect(activePanel(page)).toContainText(text, { timeout: 15000 });
  }
  // A page has one header line, as the design's (#193): its name, and no "‹ The day" line above it.
  for (const [tab, title] of [['Patients', 'Patients'], ['Staff', 'Staff'], ['Rooms', 'Rooms'], ['Availability', 'Availability'], ['Diet plans', 'Diet plans'], ['Settings', 'Settings']]) {
    await openTab(page, tab);
    await expect(activePanel(page).getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page.getByRole('button', { name: '‹ The day' })).toHaveCount(0);
  }
  // The Log opens from Settings with the demo's own changes in words (#130).
  await openTab(page, 'Settings');
  await activePanel(page).getByRole('button', { name: /^Log\b/ }).click();
  await expect(activePanel(page)).toContainText(/Today|Yesterday/, { timeout: 15000 });
  // A seeded install has residents in house, and one opens on a card that
  // leads with the week (#353); an empty list means the API is not answering.
  await openTab(page, 'Patients');
  const resident = activePanel(page).getByRole('button', { name: /Day \d+ of \d+ · leaves/ });
  await expect(resident.nth(5)).toBeVisible();
  await resident.first().click();
  await expect(page.getByRole('dialog')).toContainText('Doctor', { timeout: 15000 });
});

test('@smoke day sheet PDF prints for today', async ({ page, request }) => {
  await signIn(page);
  await passSetupIfShown(page);
  const token = await page.evaluate(() => localStorage.getItem('authToken'));
  // The centre's today, not UTC's: after 18:30 UTC that is still yesterday in India, an unseeded day (#208).
  const today = centreDay();
  const res = await request.get(`/api/daily-schedule-pdf?date=${today}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('application/pdf');
  const body = await res.body();
  expect(body.subarray(0, 4).toString()).toBe('%PDF');
  // The seed books today, so the sheet has a table, not the "no activities" page.
  expect(body.length).toBeGreaterThan(5000);
  // How many pages is checked on a fixed day in server/src/tests/daySheet.test.ts (#159).
});

test('an edit to a room is still there after a reload', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  await openTab(page, 'Rooms');
  // A centre edits its own data on day one, and an edit that looks saved but is
  // not is the failure nobody notices until the schedule is already wrong.
  // Each room is a row; a tap opens its sheet (#273).
  const rows = activePanel(page).getByRole('button', { name: / room ›$/ });
  const rename = async (from: string, to: string) => {
    await activePanel(page).getByRole('button', { name: new RegExp(`^${from}`) }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: /^Details/ }).click();
    await page.getByRole('dialog').getByLabel('Name').fill(to);
    await page.getByRole('dialog').getByRole('button', { name: 'Save the room' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };

  const original = (await rows.nth(1).innerText()).split('\n')[0].trim();
  const edited = `${original} Renamed`;
  await rename(original, edited);
  await expect(activePanel(page)).toContainText(edited, { timeout: 15000 });

  await page.reload();
  await passSetupIfShown(page);
  await openTab(page, 'Rooms');
  await expect(activePanel(page)).toContainText(edited, { timeout: 15000 });

  // Put the name back, so the day sheet and the next run see the centre as it was.
  await rename(edited, original);
  await expect(activePanel(page)).not.toContainText(edited, { timeout: 15000 });
});

test('@smoke the booking sheet books a course of sessions in one go, and Undo takes them all back', async ({ page, request }) => {
  // Its own days in 2030 and its own patient and therapy: nothing on the seeded days can be in the way.
  const DAY = '2030-04-10';
  const TAG = 'Course';
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const call = async (method: 'get' | 'post' | 'delete', path: string, data?: unknown) => {
    const res = await (request as APIRequestContext)[method](`/api${path}`, { headers, data });
    expect(res.ok(), `${method} ${path}: ${res.status()}`).toBeTruthy();
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };
  const tidy = async () => {
    for (const p of await call('get', '/patients')) if (p.name.startsWith(TAG)) await call('delete', `/patients/${p.id}`);
    for (const x of await call('get', '/staff')) if (x.name.startsWith(TAG)) await call('delete', `/staff/${x.id}`);
    for (const r of await call('get', '/rooms')) if (r.name.startsWith(TAG)) await call('delete', `/rooms/${r.id}`);
    for (const t of await call('get', '/therapies')) if (t.name.startsWith(TAG)) await call('delete', `/therapies/${t.id}`);
  };
  await tidy();
  try {
    const allWeek = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { start: '09:00', end: '18:00' }]));
    const therapy = await call('post', '/therapies', { name: `${TAG} Abhyanga`, duration_minutes: 60 });
    await call('post', '/rooms', { name: `${TAG} Room`, weekly_schedule: allWeek });
    await call('post', '/staff', { name: `${TAG} Asha`, gender: 'female', specializations: [therapy.id], weekly_schedule: allWeek });
    const patient = await call('post', '/patients', { name: `${TAG} Rekha`, gender: 'female', stay: { start_date: '2030-04-01', end_date: '2030-04-30' } });
    await signIn(page);
    await passSetupIfShown(page);
    await openTab(page, 'Back to the day');
    await showDay(page, DAY);
    await page.getByRole('button', { name: 'Book a treatment', exact: true }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Search patients').fill(patient.name);
    await sheet.getByRole('button', { name: new RegExp(`^${patient.name}`) }).first().click();
    // No therapy is chosen for the admin (#330): past a dozen therapies the list is a search.
    await sheet.getByRole('button', { name: /^Other therapies/ }).click();
    await page.getByPlaceholder('Search therapies').fill(`${TAG} Abhyanga`);
    await page.getByRole('dialog').last().getByRole('button', { name: new RegExp(`^${TAG} Abhyanga`) }).click();
    // The resident is already treated on the 11th all day, so the server skips it; the line says so before Book (#792).
    await call('post', '/appointments', { patient_id: patient.id, therapy_id: therapy.id, total_sessions: 1, start_date: '2030-04-11', end_date: '2030-04-11', preferred_days: [], preferred_time_range: { start: '09:00', end: '18:00' } });
    await sheet.getByRole('button', { name: '3', exact: true }).click();
    await expect(sheet.getByText(/One a day, Wed 10 to Sat 13 Apr, at/)).toBeVisible({ timeout: 15000 });
    const book = sheet.getByRole('button', { name: /^Book \w+, 3 days from/ });
    await expect(book).toBeEnabled({ timeout: 15000 });
    await book.click();
    // The sheet stays on Booked (#330); Undo is on it.
    await expect(sheet.getByText(/3 × .* at \d\d:\d\d, Wed 10 to Sat 13 Apr/)).toBeVisible({ timeout: 20000 });
    const booked = async () => ((await call('get', `/appointments?patient_id=${patient.id}`)) as { scheduled_date: string }[]).map((a) => a.scheduled_date.slice(0, 10)).sort();
    expect(await booked()).toEqual(['2030-04-10', '2030-04-11', '2030-04-12', '2030-04-13']);
    await sheet.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(booked, { timeout: 15000 }).toEqual(['2030-04-11']);
  } finally {
    await tidy();
  }
});

test("@smoke the day's problems are named on the first screen", async ({ page, request }) => {
  // Its own day in 2030: the seeded problem is today's, and once the centre's
  // clock passes its last treatment there is nothing left to fix (#149).
  const DAY = '2030-03-20';
  const TAG = 'Headline';
  const login = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { Authorization: `Bearer ${login.token}` };
  const call = async (method: 'get' | 'post' | 'put' | 'delete', path: string, data?: unknown) => {
    const res = await (request as APIRequestContext)[method](`/api${path}`, { headers, data });
    expect(res.ok(), `${method} ${path}: ${res.status()}`).toBeTruthy();
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };
  const tidy = async () => {
    for (const h of await call('get', '/timeoff')) if (String(h.description).startsWith(TAG)) await call('delete', `/timeoff/${h.id}`);
    for (const p of await call('get', '/patients')) if (p.name.startsWith(TAG)) await call('delete', `/patients/${p.id}`);
    for (const x of await call('get', '/staff')) if (x.name.startsWith(TAG)) await call('delete', `/staff/${x.id}`);
    for (const r of await call('get', '/rooms')) if (r.name.startsWith(TAG)) await call('delete', `/rooms/${r.id}`);
    for (const x of await call('get', '/staff')) if (x.name.startsWith(TAG)) await call('delete', `/staff/${x.id}`);
    for (const r of await call('get', '/rooms')) if (r.name.startsWith(TAG)) await call('delete', `/rooms/${r.id}`);
    for (const t of await call('get', '/therapies')) if (t.name.startsWith(TAG)) await call('delete', `/therapies/${t.id}`);
  };
  await tidy();
  // Today's patient items count on the badge on any screen day and change with the clock; only the day's own are wanted.
  await call('put', '/attention/rules', { leaves_today: { on: false }, arrival_open: { on: false }, no_diet: { on: false }, form_c: { on: false }, review_due: { on: false }, next_week: { on: false }, papers: { on: false }, no_room: { on: false }, vitals: { on: false } });
  try {
    const allWeek = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { start: '09:00', end: '18:00' }]));
    const therapy = await call('post', '/therapies', { name: `${TAG} Abhyanga`, duration_minutes: 60 });
    await call('post', '/rooms', { name: `${TAG} Room`, weekly_schedule: allWeek });
    const therapist = await call('post', '/staff', { name: `${TAG} Asha`, gender: 'female', specializations: [therapy.id], weekly_schedule: allWeek });
    // Only she gives this therapy, so marking her off cannot quietly move it.
    const resident = await call('post', '/patients', {
      name: `${TAG} Rekha`, gender: 'female', stay: { start_date: '2030-03-01', end_date: '2030-03-31' },
      preferred_staff_id: therapist.id,
    });
    await call('post', '/appointments', {
      patient_id: resident.id, therapy_id: therapy.id, total_sessions: 1,
      preferred_time_range: { start: '10:00', end: '11:00' }, start_date: DAY, end_date: DAY,
      preferred_staff_id: therapist.id, now: '2030-01-01T00:00:00.000Z',
    });
    await call('post', '/timeoff', { entity_type: 'staff', entity_id: therapist.id, date: DAY, description: `${TAG} leave` });

    await signIn(page);
    await passSetupIfShown(page);
    await showDay(page, DAY);
    // The attention pill counts what must be fixed (#62, the phone design), and
    // one tap names it with the resident in it. The count comes from the same
    // server check that refuses a booking — the pill has no rules of its own.
    // A resident with nothing booked is a rest day, not a note.
    await expect(page.locator('nav[data-kit=bar] span[aria-hidden]')).toHaveText('1', { timeout: 20000 });
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const pill = page.getByRole('dialog').getByRole('button', { name: /1 need you/ });
    await expect(pill).not.toContainText('note');
    await pill.click();
    await expect(page.getByRole('dialog')).toContainText(`${TAG} Rekha`, { timeout: 20000 });
  } finally {
    await call('put', '/attention/rules', {});
    await tidy();
  }
});

test('search finds a resident on other days and opens the card with Show this day', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  // Search covers every day, not the one on screen (#165): a resident from the
  // chips has treatments listed under day headings, and a result opens its card.
  // The chips are for a day nobody comes or goes; otherwise Search opens with those guests (searchOpens.spec.ts).
  await page.route('**/api/patients?resident_on=*', (r) => r.fulfill({ json: [] }));
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Search/ }).click();
  await expect(page.getByText('Patients', { exact: true }).first()).toBeVisible({ timeout: 15000 });
  // A resident chip is a full name; therapist chips are first names.
  // Scoped to the search page: the demo-password banner's "Change it" is two words too.
  await page.getByRole('tabpanel').getByRole('button', { name: /^\S+ \S+/ }).first().click();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  // A result row reads name, therapy, room, then its start and end times.
  const result = page.getByRole('button', { name: /\d\d:\d\d \d\d:\d\d$/ }).first();
  await expect(result).toBeVisible({ timeout: 15000 });
  // Five earlier searches are kept; opening a result puts this one first and drops the oldest (#193).
  await page.evaluate(() => localStorage.setItem('recentSearches', JSON.stringify(['q1', 'q2', 'q3', 'q4', 'q5'])));
  const searched = await page.getByPlaceholder('Name, therapy or room').inputValue();
  await result.click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Show this day' })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('recentSearches') || '[]'))).toEqual([searched, 'q1', 'q2', 'q3', 'q4']);
  // History is its own page of the card, a dated line per change, with a way back.
  await page.getByRole('dialog').getByRole('button', { name: /^History/ }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'History' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: /Back/ }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: /^When/ })).toBeVisible();
});

test('a search match inside a room name keeps the name in one piece (#193)', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Search/ }).click();
  await page.getByPlaceholder('Name, therapy or room').fill('ra');
  const mark = page.locator('mark').first();
  await expect(mark).toBeVisible({ timeout: 15000 });
  // In a flex box each highlighted piece became its own item, with a gap between: "Na ra da".
  const parents = await page.locator('mark').evaluateAll((ms) => ms.map((m) => getComputedStyle(m.parentElement!).display));
  expect(parents.filter((d) => d.includes('flex'))).toEqual([]);
});

test('a room out for some hours reads as those hours on Rooms (#189)', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  // Rooms out of use moved from Leave to Rooms (#685).
  await openTab(page, 'Rooms');
  // The seed takes a room out from 14:00 to 20:00 (a plumbing repair). It used to read
  // "27 Sept 2026, 05:30 am": UTC midnight on an Indian clock, with the hours lost.
  const line = activePanel(page).getByRole('button').filter({ hasText: /Out of use/ }).first();
  await expect(line).toContainText(/Out of use (from )?14:00/, { timeout: 15000 });
  // No other time on the row, whatever zone the centre is in.
  expect((await line.innerText()).match(/\d\d:\d\d/g)!.filter((t) => t !== '14:00' && t !== '20:00')).toEqual([]);
  // Its sheet reads the same hours, not the phone's clock (#214).
  await line.click();
  await expect(page.getByRole('dialog').getByRole('button', { name: /^Available again/ })).toContainText(/14:00/);
  await page.keyboard.press('Escape');
});

test('the day by therapist starts where the by-time view does (#193)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page);
  await passSetupIfShown(page);
  await showDay(page, '2030-03-13');
  const top = async (l: ReturnType<Page['getByText']>) => (await l.boundingBox())!.y;
  const byTime = await top(page.getByText(/ treatments?\b/).first());
  await page.getByRole('button', { name: /^Show the day by/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Therapist', exact: true }).click();
  const chip = page.getByRole('button', { name: /^Show the day by, now Therapist/ });
  await expect(chip).toBeVisible();
  // The count line and its view chip sit just under the week strip (whatever its height), at the same height in either view.
  const week = (await page.getByLabel('Week').boundingBox())!;
  expect(byTime - (week.y + week.height)).toBeLessThan(50);
  expect(Math.abs((await top(page.getByText(/ treatments?\b/).first())) - byTime)).toBeLessThan(12);
});

test('on a phone, lists are plain rows and a tap opens the edit sheet (#178)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page);
  await passSetupIfShown(page);
  // Availability (was Leave): a row opens a sheet with Delete in it.
  await openTab(page, 'Availability');
  const leave = activePanel(page).getByRole('button').filter({ hasText: /Personal/ }).first();
  await expect(leave).toBeVisible({ timeout: 15000 });
  await leave.click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Delete this entry' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Diet plans: the centre's plans; one opens its editor with Retire in it.
  await openTab(page, 'Diet plans');
  await activePanel(page).getByRole('button', { name: /now or coming$/ }).first().click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Retire this plan' })).toBeVisible({ timeout: 15000 });
  await page.keyboard.press('Escape');
  // Settings: a row opens its form in a sheet.
  await openTab(page, 'Settings');
  await activePanel(page).getByRole('button', { name: /^Opening hours/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Opens');
});

test('@smoke an admin who never finished setup is sent back to it (#60)', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const s = await (await request.get('/api/settings', { headers })).json();
  const { centre_name, address, timezone, opening_time, closing_time, slot_minutes, working_days, logo } = s;
  const put = (setup_complete: boolean) => request.put('/api/settings', { headers, data: { centre_name, address, timezone, opening_time, closing_time, slot_minutes, working_days, logo, setup_complete } });
  expect((await put(false)).ok()).toBeTruthy();
  try {
    // An example centre opens on its day, offering Make it mine (#728).
    await signIn(page);
    await page.waitForURL(/\/admin\/schedule/);
    await expect(page.getByRole('link', { name: 'Make it mine' })).toBeVisible();
    // An empty one is sent to setup and kept there.
    // The redirect to setup cancels a settings request mid-flight; that is not a failure (#762).
    await page.route('**/api/settings', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      try {
        const res = await route.fetch();
        await route.fulfill({ response: res, json: { ...(await res.json()), demo_data: false } });
      } catch { /* the page moved on */ }
    });
    await signIn(page);
    await page.waitForURL(/\/setup/);
    // Straight to the day: the wizard used to be a suggestion, skipped by typing the address.
    await page.goto('/admin/schedule');
    await page.waitForURL(/\/setup/, { timeout: 15000 });
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await put(true);
  }
});

test("a resident's details show the stay under way, not the first one on file (#220)", async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  await openTab(page, 'Patients');
  // Someone arriving today: their stay starts today, and they have older and later stays in the seed.
  await activePanel(page).getByRole('button', { name: /day 1 of/i }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Details' }).click();
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: TZ });
  const details = page.getByRole('dialog').last();
  await expect(details.getByRole('button', { name: new RegExp(`${today} to`) })).toBeVisible();
  // The old per-resident meal list is gone; the card's plan is the one place meals are read.
  await expect(details.getByText('Diet Plans')).toHaveCount(0);
});

test("a resident's card shows the doctor's last and next consultation and a plan that can be edited (#219)", async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  await openTab(page, 'Patients');
  await activePanel(page).getByRole('button', { name: /day \d+ of/i }).first().click();
  const card = page.getByRole('dialog').last();
  await expect(card.getByText('Doctor', { exact: true })).toBeVisible({ timeout: 15000 });
  await expect(card.getByText('Next', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: /^Plan(?! next week)/ }).click();
  await expect(page.getByLabel('Plan (optional)')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Plan (optional)')).toHaveCount(0);
});

test('after a consultation, the note on the day opens the resident\'s diet in one tap (#219)', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const made: string[] = [];
  const add = async (path: string, data: object) => {
    const res = await request.post(`/api/${path}`, { headers, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    const body = await res.json();
    if (body.id) made.unshift(`${path}/${body.id}`);
    return body;
  };
  // Its own consultation, over by 09:10. The server asks only once one has ended, on its own clock, so this cannot be a day in 2030.
  const first = `Seen${Date.now()}`, name = `${first} E2E`, today = centreDay();
  const week = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { start: '09:00', end: '18:00' }]));
  try {
    const therapy = await add('therapies', { name: `${name} consultation`, duration_minutes: 10, is_consultation: true });
    await add('rooms', { name: `${name} room`, weekly_schedule: week });
    const doctor = await add('staff', { name: `${name} doctor`, gender: 'female', role: 'doctor', weekly_schedule: week });
    const patient = await add('patients', { name, gender: 'female', stay: { start_date: today, end_date: centreDay(5) } });
    const booked = await add('appointments', {
      patient_id: patient.id, therapy_id: therapy.id, total_sessions: 1, preferred_staff_id: doctor.id, start_date: today, end_date: today,
      preferred_time_range: { start: '09:00', end: '09:10' }, now: centreTime(today, '00:05').toISOString(),
    });
    expect(booked.appointments[0].start_time).toBe('09:00');

    await page.clock.setFixedTime(centreTime(today, '10:00'));
    await signIn(page);
    await passSetupIfShown(page);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^\d+ (need you|to know)/ }).click();
    const note = page.getByRole('dialog').locator('div').filter({ hasText: `09:00 · ${name}` }).filter({ has: page.getByRole('button', { name: 'Diet', exact: true }) }).last();
    await expect(note).toContainText(`Seen by ${name} doctor.`);
    await note.getByRole('button', { name: 'Diet', exact: true }).click();
    // The diet sheet lived inside the Residents screen, so from the day it never showed.
    await expect(page.getByRole('dialog', { name: `Diet for ${first}` })).toBeVisible();
  } finally {
    for (const path of made) await request.delete(`/api/${path}`, { headers });
  }
});

test('Therapies offers the standard library, and a seeded centre already has all of it (#219)', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  await openTab(page, 'Therapies');
  await activePanel(page).getByRole('button', { name: /Standard therapies/ }).click();
  await expect(page.getByRole('dialog').getByText('You already have every therapy in the library.')).toBeVisible({ timeout: 15000 });
});

test('leave for a day ahead is marked from Team, and a whole day carries no hours (#219)', async ({ page, request }) => {
  await signIn(page);
  await passSetupIfShown(page);
  await openTab(page, 'Staff');
  await activePanel(page).getByRole('button', { name: /\d{2}:\d{2}–\d{2}:\d{2}/ }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /^Away (another day|for days)/ }).click();
  // The one Availability form (#695) opens in place of the quick sheet.
  const sheet = page.getByRole('dialog').last();
  // A fixed day far ahead, so the demo's own days are never touched.
  await sheet.getByLabel('From', { exact: true }).fill('2030-03-04');
  await sheet.getByLabel('Until', { exact: true }).fill('2030-03-05');
  const [req] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith('/timeoff') && r.method() === 'POST'),
    sheet.getByRole('button', { name: /^Save(, fix later)?$/ }).click(),
  ]);
  const body = req.postDataJSON();
  // Whole-day leave used to be saved as 09:00–18:00, leaving 07:00 yoga and 18:30 treatments on.
  expect(body).toMatchObject({ start_date: '2030-03-04T00:00:00.000Z', end_date: '2030-03-05T00:00:00.000Z', start_time: null, end_time: null });
  const created = await (await req.response())!.json();
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  expect((await request.delete(`/api/timeoff/${created.id}`, { headers: { Authorization: `Bearer ${token}` } })).ok()).toBe(true);
});

test('Opening hours offers India\'s public holidays, and a seeded centre is already closed on them (#219)', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  // Public holidays live with Opening hours in Settings (#288).
  await openTab(page, 'Settings');
  await activePanel(page).getByRole('button', { name: /^Opening hours/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Centre closed days/ }).click();
  const sheet = page.getByRole('dialog').last();
  // The seed keeps today and tomorrow open, so a holiday on either is still offered (#1417).
  await expect(sheet.getByText('Every public holiday ahead is already a closed day.').or(sheet.getByRole('button', { name: /^Close on [12] public holidays?$/ }))).toBeVisible({ timeout: 15000 });
  // A day of the centre's own is added, listed, and opened again from the same sheet (#709).
  await sheet.getByRole('button', { name: /^Close another day/ }).click();
  await page.getByRole('dialog').last().getByLabel('From', { exact: true }).fill('2030-03-04');
  await page.getByRole('dialog').last().getByLabel('Reason').fill('Walk retreat');
  await page.getByRole('dialog').last().getByRole('button', { name: 'Close the centre' }).click();
  const row = page.getByRole('dialog').last().getByRole('button', { name: /Walk retreat/ });
  await expect(row).toBeVisible({ timeout: 10000 });
  await row.click();
  await expect(page.getByRole('dialog').last().getByText('Walk retreat')).toHaveCount(0, { timeout: 10000 });
});

test('a resident leaving today has a departure section and a summary to take home (#219)', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  await openTab(page, 'Patients');
  const leaving = activePanel(page).locator('section').filter({ hasText: 'Leaving today' }).getByRole('button');
  await expect(activePanel(page).getByText(/treatments ·|Staying/).first()).toBeVisible({ timeout: 15000 });
  test.skip(!(await leaving.count()), 'nobody leaves today');
  await leaving.first().click();
  const card = page.getByRole('dialog').last();
  // The checklist bar opens what the summary lacks; printing is always there (story 8).
  await card.getByRole('button', { name: /^Discharge summary/ }).click({ timeout: 15000 });
  const checklist = page.getByRole('dialog').last();
  const [download] = await Promise.all([page.waitForEvent('download'), checklist.getByRole('button', { name: 'Print summary' }).click()]);
  expect(download.suggestedFilename()).toMatch(/discharge summary\.pdf$/);
  // The form opens with what the app knows filled in, and saves.
  await checklist.getByRole('button', { name: /Summary/ }).click();
  const form = page.getByRole('dialog').last();
  await expect(form.getByLabel('Condition at discharge')).toBeVisible({ timeout: 15000 }); // #303: the draft leaves it for the doctor
  await form.getByRole('button', { name: 'Save the summary' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
});

test('a resident arriving today has the arrival steps still to do (#219)', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  await openTab(page, 'Patients');
  // A day patient, a companion or a stay under four days shows the discharge bar instead, so pick by state, not seed order (#1354).
  const arriving = activePanel(page).locator('section').filter({ hasText: 'Arriving today' }).getByRole('button')
    .filter({ hasText: /Day 1 of ([4-9]|\d{2,})\b/ }).filter({ hasNotText: 'Companion' });
  await expect(activePanel(page).getByText(/Staying/).first()).toBeVisible({ timeout: 15000 });
  test.skip(!(await arriving.count()), 'no resident arrives today for four days or more');
  await arriving.first().click();
  const card = page.getByRole('dialog').last();
  // The first arrival may already have every step done: then the bar reads '✓ All 4 ready' (#1337).
  await expect(card.getByRole('button', { name: /^Arrival (\d+ of \d+|✓ All \d+) ready/ })).toBeVisible({ timeout: 15000 });
  await expect(card.getByRole('button', { name: /Vitals and what they came about/ })).toBeVisible();
});

test('Team is read by day: each person\'s hours and how booked, any day of the strip (#351)', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  await openTab(page, 'Staff');
  await expect(activePanel(page).getByText(/^\d{2}:\d{2}–\d{2}:\d{2} · Busy /).first()).toBeVisible({ timeout: 15000 });
  await activePanel(page).getByLabel('Week').getByRole('button').nth(3).click();
  await expect(activePanel(page).getByText(/ in on /)).toBeVisible();
});

test('a therapist\'s private link opens their own day with no sign-in, and a tick is kept (#219)', async ({ browser, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const staff = await (await request.get('/api/staff', { headers })).json();
  const today = centreDay();
  // Someone with a treatment today, so the page has a checklist to tick.
  let link = '';
  for (const s of staff.filter((x: { role: string }) => x.role !== 'doctor')) {
    const t = (await (await request.post(`/api/staff/${s.id}/link`, { headers })).json()).token;
    if ((await (await request.get(`/api/public/link/${t}?date=${today}`)).json()).items.length) { link = t; break; }
  }
  test.skip(!link, 'nobody has a treatment today');
  // A fresh context: no admin session, as on the therapist's phone.
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
  await page.goto(`/l/${link}`);
  await expect(page.getByText('Today', { exact: true })).toBeVisible({ timeout: 15000 });
  const box = page.getByRole('checkbox', { name: /^Room and table prepared/ }).first();
  const was = await box.isChecked();
  await box.setChecked(!was);
  await page.reload();
  await expect(page.getByRole('checkbox', { name: /^Room and table prepared/ }).first()).toBeChecked({ checked: !was, timeout: 15000 });
  await page.getByRole('checkbox', { name: /^Room and table prepared/ }).first().setChecked(was);
  await expect(page.getByText('Feedback', { exact: true })).toHaveCount(0);
  await page.goto('/l/not-a-real-link-token-000000');
  await expect(page.getByText('This link is no longer valid.', { exact: false })).toBeVisible({ timeout: 15000 });
});

test('an event is added, edited and deleted from one labelled sheet (#227)', async ({ page }) => {
  await signIn(page);
  await passSetupIfShown(page);
  await openTab(page, 'Events');
  const name = `E2E Walk ${Date.now()}`;
  await page.getByRole('button', { name: 'Add event', exact: true }).click();
  const sheet = page.getByRole('dialog').last();
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  await sheet.getByLabel(/^From/).selectOption('06:00');
  await sheet.getByLabel(/^To/).selectOption('06:30');
  await sheet.getByRole('button', { name: 'Some days' }).click();
  await sheet.getByRole('button', { name: 'sunday' }).click();
  await sheet.getByRole('button', { name: 'Optional' }).click();
  await sheet.getByRole('button', { name: 'Add the event' }).click();
  const row = activePanel(page).getByRole('button', { name: new RegExp(name) });
  await expect(row).toContainText('Sun');
  await expect(row).toContainText('optional');
  // Nothing in the sheet is wider than the phone.
  await row.click();
  const edit = page.getByRole('dialog').last();
  await expect(edit.getByLabel('Name', { exact: true })).toHaveValue(name);
  expect(await edit.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await edit.getByLabel(/^To/).selectOption('06:45');
  await edit.getByRole('button', { name: 'Save the event' }).click();
  await expect(row).toContainText('06:00–06:45');
  await row.click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'Delete' }).click();
  await expect(row).toHaveCount(0);
});

test('editing an event in the sheet keeps the dates it runs between (#227)', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const name = `E2E Range ${Date.now()}`;
  const made = await request.post('/api/program-events', { headers, data: { activity_name: name, start_time: '05:00', end_time: '05:30', recurrence: 'weekly', weekdays: ['monday'], start_date: '2030-01-01', end_date: '2030-02-01' } });
  expect(made.ok()).toBeTruthy();
  const { id } = await made.json();
  try {
    await signIn(page);
    await passSetupIfShown(page);
    await openTab(page, 'Events');
    await activePanel(page).getByRole('button', { name: new RegExp(name) }).click();
    await page.getByRole('dialog').last().getByLabel(/^To/).selectOption('05:45');
    await page.getByRole('dialog').last().getByRole('button', { name: 'Save the event' }).click();
    await expect(activePanel(page).getByRole('button', { name: new RegExp(name) })).toContainText('05:00–05:45');
    const ev = ((await (await request.get('/api/program-events', { headers })).json()) as { id: string; start_date: string; end_date: string }[]).find((e) => e.id === id)!;
    expect(ev.start_date.slice(0, 10)).toBe('2030-01-01');
    expect(ev.end_date.slice(0, 10)).toBe('2030-02-01');
  } finally {
    await request.delete(`/api/program-events/${id}`, { headers });
  }
});

test("a treatment's History reads on the centre's clock, not the phone's (#304)", async ({ browser, request }) => {
  // A phone in Auckland, a centre in India: the two clocks are hours apart.
  const ctx = await browser.newContext({ timezoneId: 'Pacific/Auckland', viewport: { width: 375, height: 812 } });
  const page = await ctx.newPage();
  try {
    const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
    const headers = { Authorization: `Bearer ${token}` };
    const today = centreDay();
    const all = (await (await request.get(`/api/appointments?date=${today}`, { headers })).json()) as { id: string; patient_id: string; notes: string | null }[];
    // A patient with one treatment today, so tapping their name opens this one and not an older card.
    const a = all.find((x) => all.filter((y) => y.patient_id === x.patient_id).length === 1)!;
    const patient = ((await (await request.get('/api/patients', { headers })).json()) as { id: string; name: string }[]).find((p) => p.id === a.patient_id)!;
    // Any change leaves a History line stamped now.
    await request.put(`/api/appointments/${a.id}`, { headers, data: { notes: `tz check ${Date.now()}` } });
    const centreNow = () => new Date().toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    await signIn(page);
    await passSetupIfShown(page);
    await page.getByText(patient.name, { exact: true }).first().click();
    const line = page.getByRole('dialog').locator('p', { hasText: /^\d+ \w+, \d\d:\d\d · / });
    await expect(line).toBeVisible({ timeout: 15000 });
    const shown = (await line.innerText()).match(/(\d\d:\d\d)/)![1];
    const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
    const gap = Math.abs(toMin(shown) - toMin(centreNow()));
    expect(Math.min(gap, 1440 - gap), `shown ${shown}, centre clock ${centreNow()}`).toBeLessThanOrEqual(2);
  } finally {
    await ctx.close();
  }
});

test('tapping the date from the bottom returns to the top and the week strip settles (#332)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page);
  await passSetupIfShown(page);
  // The strip stays open for 1.5 s after the day is picked (the list scrolling itself to now); scroll after that.
  await page.waitForTimeout(3000);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: /week ›/ }).click();
  await page.waitForTimeout(1500);
  const week = page.getByLabel('Week');
  await expect(week).toBeVisible();
  // Still shown a second later: it is not flipping.
  await page.waitForTimeout(1000);
  await expect(week).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("a trial admin who chose a password is not asked again after a reload (#711)", async ({ page }) => {
  // The trial and the password save are faked, so the demo admin's password is untouched.
  await page.route('**/api/public/support', async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), trial: { started_at: null, ends_at: null, read_only: false, plan: null, paid_until: null } } }));
  await page.route('**/set-password', (r) => r.fulfill({ json: { ok: true } }));
  await signIn(page);
  await page.waitForURL(/\/admin/);
  await page.goto('/setup');
  await page.getByLabel('Password').fill('a-new-password');
  await page.getByRole('button', { name: 'Continue' }).click();
  // An example centre opens on its day after the password (#728).
  await page.waitForURL(/\/admin\/schedule/);
  await page.goto('/setup');
  await expect(page.getByText('What is your centre called?')).toBeVisible();
});
