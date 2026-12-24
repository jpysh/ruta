// node scripts/uat-fasting-pack.mjs — a supervised fasting centre at 375x812, by reading only the screen: Make it mine, ten guests
// already in house, one guest's three diets by date, then tomorrow's sheets. Counts taps. E2E_BASE_URL: a throwaway stack, since it writes.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { cutText } from './cutText.mjs';
const APP = process.env.E2E_BASE_URL;
if (!APP) throw new Error('Set E2E_BASE_URL to a throwaway stack');
const OUT = 'docs/design/uat/2026-12-24-fasting-pack';
mkdirSync(OUT, { recursive: true });
const post = async (path, token) => (await fetch(`${APP}/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token.email ? {} : { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(token.email ? token : {}) })).json();
const { token } = await post('/auth/login', { email: 'admin@example.com', password: 'demo1234' });
const b = await chromium.launch();
const page = async (signedIn) => {
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  if (signedIn) await ctx.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  ctx.setDefaultTimeout(8000);
  return ctx.newPage();
};
let taps = 0;
const tap = async (p, l) => { await l.tap(); taps++; await p.waitForTimeout(350); };
const shot = async (p, name) => { await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/${name}.png` }); console.log(name, 'cut text:', JSON.stringify(await p.evaluate(cutText)), 'sideways:', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)); };
const failed = [];
const expect = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) failed.push(what); };
const btn = (p, n) => p.getByRole('button', { name: n }).first();
const dlg = (p) => p.getByRole('dialog').last();
const menuTo = async (p, n) => { await tap(p, btn(p, /^Menu$/)); await tap(p, dlg(p).getByRole('button', { name: n })); };
const day = (n) => new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
const GUESTS = [['Anna Berg', 'F'], ['Tom Hale', 'M'], ['Lena Fuchs', 'F'], ['Mark Olsen', 'M'], ['Ida Lind', 'F'], ['Paul Stern', 'M'], ['Rosa Marin', 'F'], ['Hugo Blanc', 'M'], ['Nora West', 'F'], ['Emil Kranz', 'M']];
try {
  const a = await page(true);
  await a.goto(APP); await a.waitForTimeout(2500);
  await tap(a, a.getByText('Make it mine').first()); await a.waitForTimeout(1200);
  await a.getByLabel('Kind of centre').first().selectOption({ label: 'Supervised fasting' }); taps += 2;
  await a.getByLabel('Centre name').fill('Lakeside Fasting Clinic');
  await a.getByLabel('Doctors').fill('Dr Eva Lang'); await a.getByLabel('Therapists', { exact: false }).last().fill('Asha\nRavi\nMeera\nJon');
  const who = a.getByText('Woman', { exact: true }), man = a.getByText('Man', { exact: true });
  await tap(a, who.nth(0)); await tap(a, who.nth(1)); await tap(a, man.nth(2)); await tap(a, who.nth(3)); await tap(a, man.nth(4)); await shot(a, '1-who');
  await tap(a, btn(a, 'Continue')); await shot(a, '2-rooms');
  await tap(a, btn(a, 'Continue')); await a.locator('textarea').first().fill(GUESTS.map(([n, g]) => [n, g, day(-2), day(12)].join('\t')).join('\n')); await a.waitForTimeout(1500); await shot(a, '3-guests');
  await tap(a, btn(a, /^Plan /)); await a.waitForTimeout(6000);
  console.log('taps to set the centre up:', taps); taps = 0;
  await shot(a, '4-tomorrow');
  // PART2
  // One guest's three diets, each from a date the doctor gave: yesterday, tomorrow, and a week on.
  await menuTo(a, /^Guests/); await tap(a, btn(a, /^Anna Berg/)); taps = 0;
  for (const [plan, n] of [['Preparation', -1], ['Fast (broth and juice)', 1], ['Building up after a fast', 7]]) {
    await tap(a, dlg(a).getByRole('button', { name: /^Diet/ }).first()); await a.waitForTimeout(900);
    await tap(a, dlg(a).getByText(plan, { exact: true }).last());
    if (n === 1) await tap(a, dlg(a).getByRole('button', { name: 'Tomorrow' }).first()); else { await dlg(a).locator('input[type=date]').first().fill(day(n)); taps += 2; }
    if (n === 7) await shot(a, '5-diet');
    await tap(a, dlg(a).getByRole('button', { name: /^Start this plan/ })); await a.waitForTimeout(1200);
  }
  console.log('taps for three diets by date:', taps);
  await shot(a, '6-card'); taps = 0;
  // The treatments: the pack's own starter, which holds no diet, so the fast stays as dated.
  await tap(a, dlg(a).getByRole('button', { name: 'Plan next week' })); await a.waitForTimeout(1500);
  await tap(a, dlg(a).getByRole('button', { name: /^Classic stay/ })); await a.waitForTimeout(1500);
  await shot(a, '7-week');
  await tap(a, dlg(a).getByRole('button', { name: /^Book (all|it)/ })); await a.waitForTimeout(2500);
  const others = dlg(a).getByRole('button', { name: /^Book the other/ }); if (await others.count()) { await tap(a, others); await a.waitForTimeout(2500); }
  console.log('taps for a week of treatments:', taps);
  await a.goto(APP); await a.waitForTimeout(2500); await shot(a, '8-tomorrow-booked');
  const h = { Authorization: `Bearer ${token}` };
  // The doctor checks: the pack turned the morning check on, nobody had to.
  const staff = await (await fetch(`${APP}/api/staff`, { headers: h })).json();
  const p = await page(false); await p.goto(`${APP}/l/${(await post(`/staff/${staff.find((s) => s.role === 'doctor').id}/link`, token)).token}?date=${day(0)}`); await p.waitForTimeout(3000);
  await tap(p, p.getByRole('button', { name: /^Morning check/ })); taps = 1;
  await tap(p, p.getByRole('region', { name: 'Morning check' }).getByRole('button', { name: /^(?!Morning)/ }).first());
  for (let i = 1; i <= 10; i++) {
    const who = await dlg(p).getByRole('heading').first().innerText();
    if (who === 'Anna Berg') { expect(/Preparation, day 2/.test(await dlg(p).innerText()), 'the check says which day of the diet it is'); await shot(p, '9-check'); }
    for (const [label, value] of [['BP', '118/76'], ['Pulse', '66'], ['Weight (kg)', '71.2']]) { await tap(p, dlg(p).getByLabel(label, { exact: true })); await p.keyboard.type(value); }
    await tap(p, dlg(p).getByText('Well', { exact: true })); await tap(p, dlg(p).getByRole('button', { name: /^Save/ }));
    await p.waitForFunction((n) => document.querySelector('[role=dialog] h2')?.textContent !== n, who);
  }
  await p.waitForTimeout(600);
  expect(/10 of 10 done/.test(await p.locator('body').innerText()), 'ten of ten done'); console.log('taps for ten guests from the doctor\'s link:', taps);
  const guests = await (await fetch(`${APP}/api/patients`, { headers: h })).json(); const anna = (guests.patients ?? guests).find((g) => g.name === 'Anna Berg');
  const g = await page(false); await g.goto(`${APP}/l/${(await post(`/patients/${anna.id}/link`, token)).token}?date=${day(1)}`); await g.waitForTimeout(3000);
  expect(/Clear vegetable broth/.test(await g.locator('body').innerText()), 'the guest\'s page says tomorrow\'s broth'); await shot(g, '10-guest');
} finally { await b.close(); }
if (failed.length) process.exit(1);
