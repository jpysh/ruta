// node scripts/uat-1436-choices.mjs — a review on the doctor's round (#1436): Same again, a standard plan, a note beside it, and a plan the desk booked marked New.
// E2E_BASE_URL picks the stack: a throwaway one, since it writes visits, plans and one booked week.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { cutText } from './cutText.mjs';
const APP = process.env.E2E_BASE_URL;
if (!APP) throw new Error('Set E2E_BASE_URL to a throwaway stack');
const OUT = 'docs/design/uat/2026-12-24-review-choices-1436';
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
const booked = async () => (await (await fetch(`${APP}/api/patients/${due.patient_id}/next-week?date=${today}`, { headers: auth })).json()).lines.length;
const all = await round(); const due = all.find((r) => r.due && r.choices?.same && r.choices.plans.length);
try {
  const open = async (x) => { await x.goto(`${APP}/l/${link}?date=${today}`); await x.getByRole('region', { name: 'Round' }).getByText(/seen$/).first().waitFor(); };
  const row = (x, r) => x.getByRole('region', { name: 'Round' }).getByRole('button', { name: new RegExp(`^${r.name}`) }).first();
  const area = (x) => x.getByLabel('Plan for the coming week');
  const p = await page(); await open(p);
  console.log(due.name, due.choices.plans.map((c) => c.name).join(' | '));
  await row(p, due).tap(); await area(p).waitFor();
  await p.getByRole('button', { name: 'Same again' }).scrollIntoViewIfNeeded(); await shot(p, '1-review');
  await p.getByRole('button', { name: 'Same again' }).tap(); await area(p).scrollIntoViewIfNeeded(); await shot(p, '2-same-again');
  await area(p).fill(`${await area(p).inputValue()}\nNo oil on the head.`);
  await p.getByLabel('Or a standard plan').selectOption({ index: 1 });
  console.log('standard plan, typed note kept:', JSON.stringify(await area(p).inputValue()));
  await area(p).scrollIntoViewIfNeeded(); await shot(p, '3-standard-plan');
  const before = await booked(); await p.getByRole('button', { name: 'Save the plan' }).tap(); await p.waitForTimeout(600);
  console.log('saved:', (await round()).find((r) => r.patient_id === due.patient_id).seen?.changed, '| lines booked before and after:', before, await booked());
  // The desk books another patient's week from paper; the doctor's list marks it until they are seen.
  const abhyanga = (await (await fetch(`${APP}/api/therapies`, { headers: auth })).json()).find((t) => t.name === 'Abhyanga');
  let other, count = 0;
  for (other of all.filter((r) => !r.due && !r.booked && r.days - r.day > 3)) {
    const res = await fetch(`${APP}/api/patients/${other.patient_id}/next-week`, { method: 'POST', headers: auth, body: JSON.stringify({ date: today, days: 7, review: false, name: 'Rejuvenation', prescriber_id: doctor.id, lines: [{ from_therapy_id: abhyanga.id, therapy_id: abhyanga.id, sessions: 3 }] }) });
    count = res.ok ? (await res.json()).count : 0;
    if (count) break;
  }
  console.log('desk booked for', other.name, count);
  if (!count) throw new Error('nothing could be booked, so there is no mark to look at');
  await open(p); const list = await round(); console.log('first of the rest:', list.find((r) => !r.due && !r.booked).name);
  await row(p, other).evaluate((e) => e.scrollIntoView({ block: 'center' })); await shot(p, '4-new-plan-booked');
  await row(p, other).tap(); await area(p).waitFor(); await shot(p, '5-what-was-booked');
  const l = await page(true); await open(l); await row(l, other).evaluate((e) => e.scrollIntoView({ block: 'center' })); await shot(l, '6-new-200');
  const rev = list.find((r) => r.choices?.plans.length && r.patient_id !== due.patient_id && !(r.booked && r.booked.doctor !== doctor.name));
  await row(l, rev).tap(); await area(l).waitFor(); await l.getByLabel('Or a standard plan').evaluate((e) => e.scrollIntoView({ block: 'center' })); await shot(l, '7-choices-200');
  await p.getByRole('button', { name: 'Seen, no change', exact: true }).last().tap(); await p.waitForTimeout(700);
  console.log('mark after the visit:', (await round()).find((r) => r.patient_id === other.patient_id).booked_plan);
} finally { await b.close(); }
