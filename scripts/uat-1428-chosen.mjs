// node scripts/uat-1428-chosen.mjs — a doctor picks a standard plan mid-stay and Plan next week opens filled with it, at 375x812 (#1428).
// E2E_BASE_URL picks the stack. Everything it books it takes back.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const APP = process.env.E2E_BASE_URL || 'http://localhost:8080';
const OUT = process.env.OUT || 'docs/design/uat/2026-12-24-chosen-plan-1428';
mkdirSync(OUT, { recursive: true });
const api = async (method, path, body, token) => { const r = await fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) }); return r.json(); };
const { token } = await api('POST', '/auth/login', { email: 'admin@example.com', password: 'demo1234' });
const doctor = (await api('GET', '/staff', null, token)).find((s) => s.role === 'doctor');
const { token: link } = await api('POST', `/staff/${doctor.id}/link`, {}, token);
const due = (await api('GET', `/public/link/${link}/round`)).find((r) => r.due && r.choices?.same && r.choices.plans.length);
const pick = due.choices.plans[0];
console.log('patient day', due.day, 'of', due.days, '| doctor picks', pick.text);
await api('PUT', `/public/link/${link}/round/${due.patient_id}`, { plan: pick.text, was: due.plan });
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
try {
  const p = await (await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })).newPage();
  p.setDefaultTimeout(15000);
  await p.addInitScript((k) => { localStorage.setItem('authToken', k); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  const shot = async (n) => { await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/${n}.png` }); };
  await p.goto(`${APP}/admin/patients?patient=${due.patient_id}`);
  const row = p.getByRole('button', { name: new RegExp(`^${due.name}`) }).first();
  const plan = p.getByRole('button', { name: 'Plan next week' }).last();
  await plan.or(row).first().waitFor();
  if (!(await plan.isVisible())) await row.click();
  const from = Date.now();
  await plan.click();
  const sheet = p.getByRole('dialog').last();
  await sheet.getByText(/ chose$/).waitFor(); await p.waitForTimeout(1200); await shot('1-opens-filled');
  await sheet.getByText('Prescribed by', { exact: true }).scrollIntoViewIfNeeded(); await shot('2-diet-and-therapies');
  await sheet.getByRole('button', { name: /^Book (all|it)/ }).click();
  const toast = p.locator('[data-sonner-toast]').filter({ hasText: /^Booked/ }); const others = sheet.getByRole('button', { name: /^Book the other/ });
  await toast.or(others).first().waitFor();
  if (await others.isVisible()) { await shot('3-named-days'); await others.click(); await toast.waitFor(); }
  await shot('4-booked');
  console.log('seconds', (Date.now() - from) / 1000, '|', (await toast.innerText()).replace(/\n/g, ' '));
  await toast.getByRole('button', { name: 'Undo' }).click(); await p.waitForTimeout(1500);
  if (await plan.isVisible()) { await plan.click(); await sheet.getByText('Repeat this week instead').click(); await sheet.getByText('Use a standard plan instead').waitFor(); await shot('5-this-week-again'); }
} finally {
  await b.close();
  await api('PUT', `/public/link/${link}/round/${due.patient_id}`, { seen: false });
}
