// node scripts/uat-1426.mjs — many patients from a message and Excel, and one from a passport photo, at 375x812 (#1426). Nothing is saved.
// E2E_BASE_URL picks the stack. Made-up people only.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const APP = process.env.E2E_BASE_URL || 'http://localhost:8080';
const OUT = 'docs/design/uat/2026-12-24-patients-in-1426';
mkdirSync(OUT, { recursive: true });
const { token } = await (await fetch(`${APP}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
await ctx.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
const p = await ctx.newPage();
const shot = async (name) => { await p.waitForTimeout(900); await p.screenshot({ path: `${OUT}/${name}.png` }); };
try {
  await p.goto(`${APP}/admin/patients`); await p.waitForTimeout(2000);
  await p.getByRole('button', { name: 'New patient', exact: true }).click(); await shot('new-patient');
  await p.getByRole('button', { name: /^Many at once/ }).click(); await shot('many-empty');
  await p.getByLabel('Message or list').fill('Maria Lopez F 2 Jan to 16 Jan +34 612 345 678\nVenkatanarasimharajuvaripeta Lakshminarayanan Subrahmanyam M 3 Jan to 9 Jan\nIda Berg 5 Jan to 12 Jan');
  await p.waitForTimeout(800); await p.getByRole('button', { name: 'Change Maria Lopez' }).scrollIntoViewIfNeeded(); await shot('message');
  await p.getByRole('button', { name: 'Discard' }).click();
  await p.getByLabel(/^Choose a (photo or )?file$/).last().setInputFiles('tests/e2e/fixtures/guests.xlsx'); await shot('excel');
  await p.getByRole('button', { name: 'Discard' }).click();
  await p.getByLabel('Choose a photo or file').last().setInputFiles('server/src/tests/pictures/list.jpg');
  await p.getByRole('button', { name: /^Add \d+/ }).waitFor({ timeout: 40000 }); await shot('list-photo');
  await p.getByRole('button', { name: 'Discard' }).click();
  await p.goto(`${APP}/admin/patients`); await p.waitForTimeout(1500);
  await p.getByRole('button', { name: 'New patient', exact: true }).click(); await shot('passport-empty');
  await p.getByLabel('Choose a photo', { exact: true }).setInputFiles('server/src/tests/pictures/list.jpg');
  await p.getByText('It could not be read').waitFor({ timeout: 60000 }); await shot('passport-unread');
  await p.getByLabel('Choose a photo', { exact: true }).setInputFiles('server/src/tests/pictures/passport.jpg');
  await p.getByText('Check the name and number against the passport.').waitFor({ timeout: 40000 }); await shot('passport-read');
} finally { await b.close(); }
