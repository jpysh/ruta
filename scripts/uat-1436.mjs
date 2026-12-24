// node scripts/uat-1436.mjs — the doctor's round on a phone (#1436): ten unchanged patients in ten taps, Undo, a changed plan, and the admin's one row.
// E2E_BASE_URL picks the stack: a throwaway one, since it writes visits and plans. Stops if a tap is not one visit.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { cutText } from './cutText.mjs';
const APP = process.env.E2E_BASE_URL;
if (!APP) throw new Error('Set E2E_BASE_URL to a throwaway stack');
const OUT = 'docs/design/uat/2026-12-24-doctor-round-1436';
mkdirSync(OUT, { recursive: true });
const { token } = await (await fetch(`${APP}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const staff = await (await fetch(`${APP}/api/staff`, { headers: auth })).json();
const doctor = staff.find((s) => s.role === 'doctor');
const link = (await (await fetch(`${APP}/api/staff/${doctor.id}/link`, { method: 'POST', headers: auth, body: '{}' })).json()).token;
const { today } = await (await fetch(`${APP}/api/public/link/${link}`)).json();
const round = async () => (await fetch(`${APP}/api/public/link/${link}/round`)).json();
const b = await chromium.launch({ executablePath: process.env.CHROMIUM });
const page = async (big) => {
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  await ctx.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  if (big) await ctx.addInitScript(() => addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%'; }));
  ctx.setDefaultTimeout(8000);
  return ctx.newPage();
};
const shot = async (p, name) => { await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/${name}.png` }); const cut = await p.evaluate(cutText); console.log(name, 'cut text:', JSON.stringify(cut), 'sideways:', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)); };
try {
  const p = await page();
  const open = async (x) => { await x.goto(`${APP}/l/${link}?date=${today}`); await x.getByRole('region', { name: 'Round' }).getByText(/seen$/).first().waitFor(); };
  await open(p);
  console.log('in house on the round:', (await round()).length, 'seen before:', (await round()).filter((r) => r.seen).length);
  await shot(p, '1-round');
  // A tap is a click on a button on screen; nothing else is pressed.
  const already = (await round()).filter((r) => r.seen && !r.seen.changed).length; const before = (await round()).filter((r) => r.seen).length;
  let taps = 0; const t0 = Date.now();
  for (; taps < 10; taps++) {
    await p.getByRole('button', { name: /^Seen, no change: / }).first().tap();
    await p.waitForFunction((n) => (document.querySelector('section[aria-label="Round"]').textContent.match(/✓ Seen/g) || []).length === n, already + taps + 1);
  }
  const seen = (await round()).filter((r) => r.seen);
  console.log(`taps: ${taps}, visits kept: ${seen.length - before}, by ${[...new Set(seen.map((r) => r.seen.by))]}, ${Date.now() - t0} ms`);
  if (seen.length - before !== 10) throw new Error('ten taps were not ten visits');
  await shot(p, '2-ten-seen');
  await p.getByRole('button', { name: 'Undo' }).tap(); await p.waitForTimeout(600);
  console.log('after Undo:', (await round()).filter((r) => r.seen).length);
  // Two plans changed.
  for (const text of ['Stop Shirodhara. Kati Vasti for 5 days.', 'Udvartana daily for 7 days, light diet.']) {
    const next = (await round()).find((r) => !r.seen && r.last && !(r.booked && r.booked.doctor !== doctor.name));
    await p.getByRole('region', { name: 'Round' }).getByRole('button', { name: new RegExp(`^${next.name}`) }).tap();
    await p.getByLabel('Plan for the coming week').fill(text);
    if (text.startsWith('Stop')) await shot(p, '3-change-plan');
    await p.getByRole('button', { name: 'Save the plan' }).tap(); await p.waitForTimeout(600);
  }
  await p.getByRole('region', { name: 'Round' }).getByRole('button', { name: /Plan changed/ }).first().tap();
  await shot(p, '4-changed-reopened');
  const l = await page(true); await open(l); await shot(l, '5-round-200');
  await l.getByRole('button', { name: /^Seen, no change: / }).first().scrollIntoViewIfNeeded(); await shot(l, '6-round-200-rows');
  // The desk writes while the doctor's sheet is open: the typed text stays, the newer plan shows, and a second save goes through.
  await p.getByRole('button', { name: 'Close', exact: true }).last().tap(); await p.waitForTimeout(500);
  const late = (await round()).find((r) => !r.seen && !(r.booked && r.booked.doctor !== doctor.name));
  await p.getByRole('region', { name: 'Round' }).getByRole('button', { name: new RegExp(`^${late.name}`) }).tap();
  await p.getByLabel('Plan for the coming week').fill('Add Nasya for 3 days.');
  await fetch(`${APP}/api/patients/${late.patient_id}`, { method: 'PUT', headers: auth, body: JSON.stringify({ doctor_plan: 'Booked plan: Detox week. Prescribed by Dr Lakshmi Menon.' }) });
  await p.getByRole('button', { name: 'Save the plan' }).tap(); await p.waitForTimeout(700);
  const note = await p.getByText(/the plan changed while you were writing/).boundingBox(); if (note.y < 150 || note.y > 650) throw new Error('the notice is off the screen');
  await shot(p, '10-newer-plan');
  console.log('typed text kept:', await p.getByLabel('Plan for the coming week').inputValue(), '| stored:', (await round()).find((r) => r.patient_id === late.patient_id).plan);
  await p.getByRole('button', { name: 'Save the plan' }).tap(); await p.waitForTimeout(600);
  console.log('second save stored:', (await round()).find((r) => r.patient_id === late.patient_id).plan);
  // The admin's side: one row, then the week to book from the doctor's words.
  const a = await page(); await a.goto(`${APP}/`); await a.waitForTimeout(2500);
  await a.getByRole('button', { name: 'Menu', exact: true }).tap(); await a.waitForTimeout(700);
  await a.getByRole('dialog').last().getByRole('button', { name: /need you/ }).tap(); await a.waitForTimeout(1500);
  const row = a.getByText(/changed \d+ plans/); await row.scrollIntoViewIfNeeded(); await shot(a, '7-admin-one-row');
  await a.getByRole('button', { name: /^Show the \d+$/ }).tap();
  const one = a.getByRole('button', { name: /changed the plan/ }).first(); await one.scrollIntoViewIfNeeded(); await shot(a, '8-admin-each');
  await one.tap(); await a.waitForTimeout(1500); await shot(a, '9-admin-book');
} finally { await b.close(); }
