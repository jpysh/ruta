// E2E_BASE_URL=http://localhost:8097 node scripts/uat-1453.mjs — a first-time naturopathy admin at 375x812, from setup
// to tomorrow's sheet (#1453). Only on a throwaway stack still showing the example, which it replaces. Made-up people.
// Every screen's words are searched for Ayurveda's, and listed at the end.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const APP = process.env.E2E_BASE_URL;
if (!APP || APP.includes(':8080')) throw new Error('Name a throwaway stack in E2E_BASE_URL; this replaces its example.');
const OUT = 'docs/design/uat/2026-12-24-naturopathy-1453';
mkdirSync(OUT, { recursive: true });
let token;
const raw = (path, method = 'GET', body) => fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
const api = async (...a) => (await raw(...a)).json();
({ token } = await api('/auth/login', 'POST', { email: 'admin@example.com', password: 'demo1234' }));
// Run again on the same stack, it goes on from the centre it set up.
const before = await api('/settings');
const ours = before.centre_name === 'Specimen Nature Cure';
if (!ours) assert.equal(before.demo_data, true, 'This stack no longer shows the example.');
const WORDS = /[^\n]*(ayurved|ayush|dosha|doshic|purif|panchakarma|sattvic|samsarjana|snehapana|virechana|vamana|abhyanga|shirodhara|kizhi|vasti\b|basti\b|nasya|guggulu|BAMS|vaidya|\boils?\b|NABH|आयुर्वेद)[^\n]*/gi;
const found = [];
const scan = (where, text) => { for (const m of new Set(text.match(WORDS) ?? [])) found.push([where, m.trim().slice(0, 140)]); };
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
await ctx.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
const p = await ctx.newPage(); p.setDefaultTimeout(8000);
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
const see = async (name, full = false) => {
  await p.waitForTimeout(500);
  const text = await p.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog]')].pop() ?? document.body; return `${d.innerText}\n${[...d.querySelectorAll('[placeholder]')].map((x) => x.placeholder).join('\n')}\n${[...d.querySelectorAll('input,textarea')].map((x) => x.value).join('\n')}`; });
  scan(name, text);
  await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
  return text;
};
const go = async (path) => { await p.goto(`${APP}${path}`); await p.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {}); };
const rows = [];
const step = async (name, f) => { try { await f(); rows.push([name, 'pass']); } catch (e) { rows.push([name, `FAIL ${String(e.message).split('\n')[0]}`]); await p.screenshot({ path: `${OUT}/fail-${rows.length}.png` }).catch(() => {}); } console.log(...rows.at(-1)); };

let patient, sheet;
if (ours) patient = (await api('/patients')).find((x) => x.name === 'Specimen Nila');
else {
await step('Kind asked first, naturopathy picked', async () => {
  await go('/setup/mine');
  assert.match(await p.locator('form label').first().innerText(), /Kind of centre/);
  await p.getByLabel('Kind of centre').selectOption('naturopathy');
  await p.getByLabel('Centre name').fill('Specimen Nature Cure');
  await p.getByLabel('Doctors').fill('Dr Specimen Asha');
  await p.getByLabel('Therapists').fill('Specimen Lata\nSpecimen Ravi\nSpecimen Meena\nSpecimen Dev');
  const women = p.getByRole('button', { name: 'Woman' }).or(p.getByRole('radio', { name: 'Woman' })), men = p.getByRole('button', { name: 'Man', exact: true }).or(p.getByRole('radio', { name: 'Man', exact: true }));
  await women.nth(0).click(); await women.nth(1).click(); await men.nth(2).click(); await women.nth(3).click(); await men.nth(4).click();
  await p.evaluate(() => window.scrollTo(0, 0));
  await see('1-kind');
  await p.getByRole('button', { name: 'Continue' }).click();
});
await step('Rooms and therapies are naturopathy\'s', async () => {
  const text = await see('2-rooms-therapies', true);
  assert.match(text, /Hydrotherapy Room 1/); assert.match(text, /Hip Bath/); assert.doesNotMatch(text, /Abhyanga/);
  for (const c of ['Morning Yoga', 'Breakfast', 'Lunch', 'Dinner']) await p.getByText(c, { exact: false }).last().click();
  await p.getByRole('button', { name: 'Continue' }).click();
});
await step('Two patients arrive tomorrow, setup finishes', async () => {
  await p.getByLabel('Patients').fill('Specimen Nila\nSpecimen Omar');
  await p.getByRole('button', { name: 'Woman' }).or(p.getByRole('radio', { name: 'Woman' })).first().click();
  await p.getByRole('button', { name: 'Man', exact: true }).or(p.getByRole('radio', { name: 'Man', exact: true })).nth(1).click();
  await see('3-patients');
  await p.getByRole('button', { name: /^Plan tomorrow/ }).click();
  await p.waitForURL(/admin\/schedule/, { timeout: 30000 }); await p.waitForTimeout(1500); await p.waitForLoadState('networkidle').catch(() => {});
  await see('4-tomorrow');
  const s = await api('/settings'); assert.equal(s.centre_kind, 'naturopathy'); assert.equal(s.setup_complete, true);
  patient = (await api('/patients')).find((x) => x.name === 'Specimen Nila');
});
}
await step('Diets, packages, library and starters are its own', async () => {
  assert.deepEqual((await api('/diet-templates')).map((d) => d.name), ['Constructive diet', 'Eliminative diet (juices and liquids)', 'Soothing diet']);
  assert.ok((await api('/packages')).every((x) => x.name.startsWith('Nature cure')));
  assert.ok((await api('/therapy-library')).some((t) => t.name === 'Colon Hydrotherapy'));
  const c = await api('/starter-courses'); assert.deepEqual(c.map((x) => x.name), ['Yoga and naturopathy', 'Yoga and naturopathy', 'Weight management', 'Pain management', 'Pain management']);
  assert.deepEqual(c.flatMap((x) => x.blocked), []);
});
for (const [name, path] of [['5-therapies', '/admin/therapies'], ['6-team', '/admin/team'], ['6b-staff', '/admin/staff'], ['6c-guestrooms', '/admin/guestrooms'], ['7-events', '/admin/events'], ['8-patients', '/admin/patients'], ['9-diet', '/admin/diet'], ['10-settings', '/admin/settings'], ['11-rooms', '/admin/rooms']])
  await step(`Screen ${name}`, async () => { await go(path); await see(name); });
await step('Add a therapy: no purification switch', async () => {
  await go('/admin/therapies'); await p.getByText('Hip Bath', { exact: true }).first().click(); await p.waitForTimeout(700);
  assert.doesNotMatch(await see('12-therapy-sheet'), /purification/i);
});
const tomorrow = new Date(Date.now() + 86400000 + 5.5 * 3600000).toISOString().slice(0, 10);
const openCard = async () => { await go('/admin/patients'); await p.getByText('Specimen Nila').first().click(); await p.waitForTimeout(900); };
await step('The card, and a week from a starter, booked', async () => {
  await openCard(); await see('13-card');
  if ((await api(`/appointments?patient_id=${patient.id}`)).length < 5) {
    await p.getByText('Plan next week').last().click(); await p.getByText('Yoga and naturopathy').first().click(); await p.waitForTimeout(1500);
    await see('14-plan');
    await p.getByRole('dialog').last().getByRole('button', { name: /^Book/ }).last().click(); await p.waitForTimeout(3000);
  }
});
await step('Settings: letterhead, packages, doctor; the library; the empty-install wizard', async () => {
  for (const [name, row] of [['15-letterhead', 'Centre and letterhead'], ['16-packages', 'Packages and accommodation'], ['17-needs-you', 'What needs you']]) {
    await go('/admin/settings'); await p.getByRole('button', { name: new RegExp(`^${row}`) }).first().click(); await p.waitForTimeout(900);
    if (name === '15-letterhead') for (const d of await p.getByRole('dialog').last().locator('button[aria-expanded=false]').all()) await d.click().catch(() => {});
    await see(name);
  }
  await go('/admin/therapies'); await p.getByText('Standard therapies').first().click(); await see('18-library');
  await go('/setup'); await see('19-wizard');
});
await step('Diet plans and a new plan', async () => { await go('/admin/diet'); await see('9-diet'); await p.getByText('Soothing diet').first().click(); await see('20-diet-plan'); });
const next = new Date(Date.parse(tomorrow) + 86400000).toISOString().slice(0, 10);
const pdf = async (name, path) => {
  const r = await raw(path); assert.equal(r.status, 200, `${name} ${r.status}`);
  const file = `${process.env.PDF || '.'}/1453-${name}.pdf`; writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  const text = execFileSync('pdftotext', ['-layout', file, '-']).toString(); scan(name, text); return text;
};
await step('The printed sheets', async () => {
  sheet = await pdf('tomorrow', `/daily-schedule-pdf?date=${tomorrow}`); assert.match(sheet, /Specimen Nature Cure/); assert.match(sheet, /Nila/);
  sheet += await pdf('first-treatment-day', `/daily-schedule-pdf?date=${next}`); assert.match(sheet, /Mud Pack/);
});
console.log(sheet); console.log('page errors', errors);
console.log('WORDS'); for (const [w, t] of found) console.log(`${w}: ${t}`);
await b.close();
