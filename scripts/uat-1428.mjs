// node scripts/uat-1428.mjs — a 14 day stay from the patient's card, at 375x812 and at 200% text (#1428).
// E2E_BASE_URL picks the stack, CHROMIUM a browser already installed. A made-up patient, taken away again.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const APP = process.env.E2E_BASE_URL || 'http://localhost:8080';
const OUT = 'docs/design/uat/2026-12-24-stay-plans-1428';
const PDF = process.env.PDF_OUT || '/tmp/uat-1428.pdf';
mkdirSync(OUT, { recursive: true });
const api = (method, path, body, token) => fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
const { token } = await (await api('POST', '/auth/login', { email: 'admin@example.com', password: 'demo1234' })).json();
const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + n * 86400000));
const slot = (await (await api('GET', `/consultations/next?date=${day(0)}`, null, token)).json()).slots?.[0];
const made = await (await api('POST', '/patients', { name: 'Specimen Ida Berg', gender: 'female', food_limits: 'No dairy', stay: { start_date: day(0), end_date: day(14) } }, token)).json();
if (slot?.date === day(0)) await api('POST', '/appointments/one', { patient_id: made.id, therapy_id: slot.therapy_id, date: slot.date, start_time: slot.start_time, staff_id: slot.staff_id, room_id: slot.room_id, confirm: true }, token);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
try {
  for (const big of [false, true]) {
    const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
    await ctx.addInitScript(([t, z]) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); if (z) addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%'; }); }, [token, big]);
    const p = await ctx.newPage();
    const shot = async (name) => { await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/${big ? '200-' : ''}${name}.png` }); };
    await p.goto(`${APP}/admin/patients`);
    await p.getByRole('button', { name: /^Specimen Ida Berg/ }).first().click();
    const sheet = p.getByRole('dialog').last();
    const plan = sheet.getByRole('button', { name: 'Plan next week' });
    await plan.waitFor();
    let taps = 0; const from = Date.now();
    const tap = async (l) => { await l.click(); taps++; };
    await tap(plan);
    await sheet.getByRole('button', { name: 'Whole stay', exact: true }).waitFor(); await shot('1-opens-on-a-week');
    await tap(sheet.getByRole('button', { name: 'Whole stay', exact: true })); await shot('2-whole-stay');
    await tap(sheet.getByRole('button', { name: /^Gentle detox, 13 days/ })); await shot('3-starter');
    await sheet.getByText('Prescribed by', { exact: true }).scrollIntoViewIfNeeded(); await shot('4-prescription');
    const wide = await p.evaluate(() => document.documentElement.scrollWidth); if (wide > 375) console.log('SIDEWAYS SCROLL', wide);
    await tap(sheet.getByRole('button', { name: /^Book all \d+/ }));
    const toast = p.locator('[data-sonner-toast]').filter({ hasText: /^Booked/ });
    const others = sheet.getByRole('button', { name: /^Book the other/ });
    await toast.or(others).waitFor();
    if (await others.isVisible()) { await shot('5-named-days'); await tap(others); await toast.waitFor(); }
    console.log(big ? '200%' : '100%', 'taps', taps, 'seconds', (Date.now() - from) / 1000, '|', (await toast.innerText()).replace(/\n/g, ' '));
    await p.screenshot({ path: `${OUT}/${big ? '200-' : ''}6-booked.png` });
    if (!big) {
      const pdf = await fetch(`${APP}/api/daily-schedule-pdf?date=${day(5)}`, { headers: { Authorization: `Bearer ${token}` } });
      writeFileSync(PDF, Buffer.from(await pdf.arrayBuffer()));
      console.log(execFileSync('pdftotext', ['-layout', PDF, '-']).toString().split('\n').map((l, i, a) => (/Ida/.test(l) ? a.slice(Math.max(0, i - 3), i + 5).join('\n') : '')).filter(Boolean).join('\n---\n'));
      console.log((await (await api('GET', `/patients/${made.id}/day?date=${day(0)}`, null, token)).json()).doctor_plan);
    }
    const count = async () => (await (await api('GET', `/appointments?patient_id=${made.id}`, null, token)).json()).length;
    const had = await count();
    await toast.getByRole('button', { name: 'Undo' }).click(); await p.waitForTimeout(1500);
    console.log('booked', had, 'after Undo', await count());
    await shot('7-undone');
    await ctx.close();
  }
  // A day with no free time is named with its reason before anything is booked.
  {
    const p = await (await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })).newPage();
    await p.addInitScript((k) => { localStorage.setItem('authToken', k); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
    await p.goto(`${APP}/admin/patients`);
    await p.getByRole('button', { name: /^Specimen Ida Berg/ }).first().click();
    const s = p.getByRole('dialog').last();
    await s.getByRole('button', { name: 'Plan next week' }).click(); await s.getByRole('button', { name: /^Weight, 13 days/ }).click();
    await s.getByRole('button', { name: /^Book all/ }).click(); await p.waitForTimeout(1500);
    await p.screenshot({ path: `${OUT}/5-named-days.png` });
    console.log('Weight:', await s.getByRole('button', { name: /^Book the other/ }).count() ? 'days named' : 'booked, no gap that day');
  }
  // Someone the doctor ruled a therapy out for, with a rest day.
  const t = (await (await api('GET', '/therapies', null, token)).json()).find((x) => x.name === 'Udvartana');
  const r = await api('PUT', `/patients/${made.id}`, { treatment_limits: { rest_days: [{ date: day(3), why: 'after travel' }], not_for: [{ therapy_id: t.id, why: 'skin rash' }] } }, token);
  console.log('limits', r.status);
  const p = await (await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })).newPage();
  await p.addInitScript((k) => { localStorage.setItem('authToken', k); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  await p.goto(`${APP}/admin/patients`);
  await p.getByRole('button', { name: /^Specimen Ida Berg/ }).first().click();
  const s = p.getByRole('dialog').last();
  await s.getByRole('button', { name: 'Plan next week' }).click(); await s.getByRole('button', { name: 'Whole stay', exact: true }).click();
  await s.getByText(/^Without Udvartana/).first().waitFor(); await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/8-ruled-out.png` });
} finally {
  await b.close();
  await api('DELETE', `/patients/${made.id}`, null, token);
}
