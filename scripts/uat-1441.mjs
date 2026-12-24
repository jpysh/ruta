// node scripts/uat-1441.mjs — the plan sheet says sessions moved off days with no free time (#1441), at 375x812.
// E2E_BASE_URL picks a throwaway stack. Made-up patient, therapy and therapist.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const APP = process.env.E2E_BASE_URL || 'http://localhost:8080';
const OUT = 'docs/design/uat/2026-12-24-moved-sessions-1441';
mkdirSync(OUT, { recursive: true });
let token;
const api = async (method, path, body) => {
  const r = await fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
  return r.json();
};
({ token } = await api('POST', '/auth/login', { email: 'admin@example.com', password: 'demo1234' }));
const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + n * 86400000));
const hours = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { start: '09:00', end: '18:00' }]));
const therapy = await api('POST', '/therapies', { name: 'Specimen oil pour', duration_minutes: 60 });
const staff = await api('POST', '/staff', { name: 'Specimen Mira', gender: 'female', specializations: [therapy.id], weekly_schedule: hours });
for (const n of [1, 2]) await api('POST', '/timeoff', { entity_type: 'staff', entity_id: staff.id, date: day(n), start_date: day(n), end_date: day(n), description: 'Specimen leave' });
await api('POST', '/patients', { name: 'Specimen Ida Berg', gender: 'female', stay: { start_date: day(0), end_date: day(20) } });
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
try {
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  const p = await ctx.newPage();
  await p.goto(`${APP}/admin/patients`);
  await p.getByRole('button', { name: /^Specimen Ida Berg/ }).first().click();
  const sheet = p.getByRole('dialog').last();
  await sheet.getByRole('button', { name: 'Plan next week' }).click();
  await sheet.getByRole('button', { name: '14 days', exact: true }).click();
  await sheet.getByRole('switch', { name: /Specimen oil pour/ }).click();
  await sheet.getByLabel('Sessions of Specimen oil pour').selectOption('7');
  const line = sheet.getByText(/moved to/);
  await line.waitFor();
  await line.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  console.log(await line.innerText());
  await p.screenshot({ path: `${OUT}/1-sessions-moved.png` });
} finally {
  await b.close();
}
