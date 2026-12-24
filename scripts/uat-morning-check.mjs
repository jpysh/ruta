// node scripts/uat-morning-check.mjs — the morning check at 375x812: switched on in Settings, a nurse added in Staff, then ten
// guests checked from the nurse's link by reading only the screen. Counts taps. E2E_BASE_URL: a throwaway stack, since it writes.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { cutText } from './cutText.mjs';
const APP = process.env.E2E_BASE_URL;
if (!APP) throw new Error('Set E2E_BASE_URL to a throwaway stack');
const OUT = 'docs/design/uat/2026-12-24-morning-check';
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
try {
  const a = await page(true);
  await a.goto(APP); await a.waitForTimeout(1500);
  await menuTo(a, /^Settings/); await tap(a, btn(a, /^Centre details/));
  await tap(a, dlg(a).getByText('Guests are checked every morning')); await shot(a, '1-settings');
  await tap(a, dlg(a).getByRole('button', { name: /^Save/ })); await a.waitForTimeout(800);
  console.log('taps to switch it on:', taps); taps = 0;
  await a.goto(APP); await a.waitForTimeout(1500); await menuTo(a, /^Staff/);
  await tap(a, btn(a, /^Add|^\+/)); await dlg(a).getByLabel('Name', { exact: true }).fill('Nurse Asha');
  await tap(a, dlg(a).getByRole('button', { name: 'Female' })); await tap(a, dlg(a).getByText('Does the morning check')); await shot(a, '2-staff');
  await tap(a, dlg(a).getByRole('button', { name: /^(Save|Add)/ }).last()); await a.waitForTimeout(800);
  console.log('taps to add the nurse:', taps); taps = 0;
  const staff = await (await fetch(`${APP}/api/staff`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const nurse = staff.find((s) => s.name === 'Nurse Asha');
  const link = (await post(`/staff/${nurse.id}/link`, token)).token;
  const p = await page(false);
  // By date: after closing the link opens on tomorrow, which has no check yet.
  const { today } = await (await fetch(`${APP}/api/public/link/${link}`)).json();
  await p.goto(`${APP}/l/${link}?date=${today}`); await p.getByRole('region', { name: 'Morning check' }).getByText(/of \d+ done/).waitFor();
  await shot(p, '3-list');
  await tap(p, p.getByRole('region', { name: 'Morning check' }).getByRole('button').first());
  const t0 = Date.now();
  for (let i = 1; i <= 10; i++) {
    const who = await dlg(p).getByRole('heading').first().innerText();
    for (const [label, value] of [['BP', i === 4 ? '85/38' : '118/76'], ['Pulse', '66'], ['Weight (kg)', '71.2']]) { await tap(p, dlg(p).getByLabel(label, { exact: true })); await p.keyboard.type(value); }
    await tap(p, dlg(p).getByRole('radio', { name: i === 7 ? 'Unwell' : 'Well', exact: true }).or(dlg(p).getByRole('button', { name: i === 7 ? 'Unwell' : 'Well', exact: true })).first());
    if (i === 1) await shot(p, '4-guest');
    await tap(p, dlg(p).getByRole('button', { name: /^Save/ }));
    if (i === 4) { await shot(p, '5-unusual'); const y = await dlg(p).getByRole('button', { name: 'Yes, save it' }).boundingBox(), f = await dlg(p).getByRole('button', { name: 'Answer the question above' }).boundingBox(); expect(y.y + y.height <= f.y, 'the question and its button show without scrolling'); await tap(p, dlg(p).getByRole('button', { name: 'Yes, save it' })); }
    await p.waitForFunction((n) => !document.querySelector('[role=dialog]')?.textContent.includes(n), who);
  }
  console.log(`ten guests: ${taps} taps (one to open the first, one more for the unusual reading), ${Date.now() - t0} ms by script`);
  await p.keyboard.press('Escape'); await p.waitForTimeout(500);
  const text = await p.getByRole('region', { name: 'Morning check' }).innerText();
  expect(/^\s*Morning check[\s\S]{0,20}10 of/i.test(text), 'the list counts ten done'); expect((text.match(/Told to the admin and the doctor/g) || []).length === 2, 'two guests are marked as told');
  await p.evaluate(() => scrollTo(0, 0)); await shot(p, '6-ten-done');
  await a.goto(APP); await a.waitForTimeout(2000); const day = await a.locator('body').innerText();
  expect(/85\/38/.test(day) && /unwell/i.test(day), 'both are in red on the admin\'s day'); await shot(a, '7-admin');
  const doctor = staff.find((s) => s.role === 'doctor');
  const d = await page(false); await d.goto(`${APP}/l/${(await post(`/staff/${doctor.id}/link`, token)).token}?date=${today}`); await d.waitForTimeout(2500);
  const round = await d.locator('body').innerText();
  expect(/85\/38/.test(round) && /unwell/i.test(round), 'both are on the doctor\'s round'); expect(/Morning check\s*10 of/i.test(round), 'the doctor sees ten done in one folded row'); await shot(d, '8-doctor');
} finally { await b.close(); }
if (failed.length) process.exit(1);
