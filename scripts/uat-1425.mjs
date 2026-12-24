// node scripts/uat-1425.mjs before|after — sheets at 375x812: scrim, speed, Close, a kept draft, typed date of birth, photo choice (#1425).
// E2E_BASE_URL picks the stack. Made-up people only; the patient it adds is taken away again.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const APP = process.env.E2E_BASE_URL || 'http://localhost:8080';
const TAG = process.argv[2] || 'after';
const OUT = 'docs/design/uat/2026-12-24-sheets-1425';
mkdirSync(OUT, { recursive: true });
const post = (path, body, token) => fetch(`${APP}/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
const { token } = await post('/auth/login', { email: 'admin@example.com', password: 'demo1234' });
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const made = await post('/patients', { name: 'Specimen Ida Berg', gender: 'female', country: 'Norway', on_site: false, stay: { start_date: today, end_date: today } }, token);
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
await ctx.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
const p = await ctx.newPage();
const shot = async (name) => { await p.waitForTimeout(600); await p.screenshot({ path: `${OUT}/${TAG}-${name}.png` }); };
try {
  await p.goto(`${APP}/admin/patients`); await p.waitForTimeout(2500);
  await p.getByRole('button', { name: 'New patient', exact: true }).click();
  const sheet = p.getByRole('dialog');
  console.log(TAG, JSON.stringify(await sheet.evaluate((el) => {
    const c = [...el.querySelectorAll('button')].find((x) => x.textContent === 'Close' || x.getAttribute('aria-label') === 'Close').getBoundingClientRect();
    return { opens: getComputedStyle(el).animationDuration, scrim: getComputedStyle(el.previousElementSibling).backgroundColor, close: `${Math.round(c.width)}x${Math.round(c.height)}` };
  })));
  await shot('new-patient');
  await sheet.getByLabel('Name', { exact: true }).fill('Specimen Half Typed');
  await shot('typed');
  await p.mouse.click(180, 20); await shot('stray-tap');
  await p.getByRole('button', { name: 'New patient', exact: true }).click(); await p.waitForTimeout(500);
  console.log('after a stray tap the name is:', JSON.stringify(await sheet.getByRole('textbox', { name: 'Name', exact: true }).inputValue()));
  await shot('opened-again');
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  await p.getByRole('button', { name: 'Menu', exact: true }).click(); await shot('menu'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  await p.getByText(made.name, { exact: true }).first().click(); await p.waitForTimeout(1200); await shot('card');
  const row = p.getByRole('button', { name: /^Passport photo/ }); await row.scrollIntoViewIfNeeded();
  if (TAG === 'after') { await row.click(); await shot('photo-choice'); await p.keyboard.press('Escape'); await p.waitForTimeout(400); }
  await p.getByRole('button', { name: /^Details/ }).click(); await p.waitForTimeout(800);
  const dob = p.getByLabel('Date of birth (optional)');
  await dob.scrollIntoViewIfNeeded();
  if (TAG === 'after') await dob.pressSequentially('07031984');
  await shot('birth');
} finally {
  await b.close();
  await fetch(`${APP}/api/patients/${made.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
}
