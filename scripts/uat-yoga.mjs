// E2E_BASE_URL=http://localhost:8116 node scripts/uat-yoga.mjs — a first-time yoga centre at 375x812, from setup to
// tomorrow's sheet. Only on a throwaway stack still showing the example, which it replaces. Made-up people.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const APP = process.env.E2E_BASE_URL;
if (!APP || APP.includes(':8080')) throw new Error('Name a throwaway stack in E2E_BASE_URL; this replaces its example.');
const OUT = process.env.OUT || 'docs/design/uat/2026-12-24-yoga'; mkdirSync(OUT, { recursive: true });
const PDF = process.env.PDF || '.';
let token;
const raw = (path, method = 'GET', body) => fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
const api = async (...a) => (await raw(...a)).json();
({ token } = await api('/auth/login', 'POST', { email: 'admin@example.com', password: 'demo1234' }));
const ours = (await api('/settings')).centre_name === 'Specimen Yoga';
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' });
await ctx.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
const p = await ctx.newPage(); p.setDefaultTimeout(8000);
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
const WRONG = /[^\n]*(patient|therapist|abhyanga|ayurved|dosha|nothing (is )?booked|no teacher is in|consultation|treatments? on this|OPD)[^\n]*/gi;
const found = [];
const see = async (name, full = false) => {
  await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
  const text = await p.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog]')].pop() ?? document.body; return `${d.innerText}\n${[...d.querySelectorAll('[placeholder]')].map((x) => x.placeholder).join('\n')}`; });
  for (const m of new Set(text.match(WRONG) ?? [])) found.push([name, m.trim().slice(0, 140)]);
  return text;
};
const go = async (path) => { await p.goto(`${APP}${path}`); await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); };
const step = async (name, f) => { try { await f(); console.log(name, 'pass'); } catch (e) { console.log(name, `FAIL ${String(e.message).slice(0, 400)}`); await p.screenshot({ path: `${PDF}/fail.png` }).catch(() => {}); } };
if (!ours) {
  await step('Setup: who', async () => {
    await go('/setup/mine'); await p.getByLabel('Kind of centre').selectOption('yoga');
    await p.getByLabel('Centre name').fill('Specimen Yoga'); await p.getByLabel(/^Teachers/).fill('Specimen Tara');
    await p.getByRole('button', { name: 'Woman' }).or(p.getByRole('radio', { name: 'Woman' })).first().click();
    const t = await see('1-who', true); assert.doesNotMatch(t, /Doctors/); await p.getByRole('button', { name: 'Continue' }).click();
  });
  await step('Setup: rooms and classes', async () => {
    for (const c of ['Morning meditation', 'Morning yoga', 'Breakfast', 'Lunch', 'Evening yoga', 'Dinner', 'Evening meditation', 'Welcome circle', 'Closing circle']) await p.getByText(c, { exact: false }).last().click();
    const t = await see('2-classes', true); assert.match(t, /day 1, arrival/); await p.getByRole('button', { name: 'Continue' }).click();
  });
  await step('Setup: guests', async () => {
    await p.getByLabel('Guests').fill('Specimen Nila\nSpecimen Omar\nSpecimen Pia');
    for (let i = 0; i < 3; i++) await p.getByRole('button', { name: 'Woman' }).or(p.getByRole('radio', { name: 'Woman' })).nth(i).click();
    const t = await see('3-guests'); assert.match(t, /week's stay/);
    await p.getByRole('button', { name: /^Plan tomorrow/ }).click(); await p.waitForURL(/admin\/schedule/, { timeout: 30000 }); await p.waitForTimeout(2500);
  });
}
const at = (n) => new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
const nila = (await api('/patients')).find((x) => x.name === 'Specimen Nila');
await step('Tomorrow', async () => { await go(`/admin/schedule?date=${at(1)}`); const t = await see('4-tomorrow'); assert.doesNotMatch(t, /not at/); assert.match(t, /Welcome circle/); assert.doesNotMatch(t, /0 treatments/); });
await step('Card', async () => { await go('/admin/patients'); await p.getByText('Specimen Nila').first().click(); await p.waitForTimeout(900); assert.doesNotMatch(await see('5-card'), /Prescription|Vitals|External tests/); });
await step('Print sheet', async () => { await go(`/admin/schedule?date=${at(1)}`); await p.getByRole('button', { name: /^(Print|Menu|More)/ }).first().click(); await see('6-menu'); });
for (const [n, path] of [['7-events', '/admin/events'], ['8-team', '/admin/team'], ['9-patients', '/admin/patients'], ['10-settings', '/admin/settings']]) await step(n, async () => { await go(path); assert.doesNotMatch(await see(n), /Free all day/); });
await step('Guest link', async () => { const { token: t } = await api(`/patients/${nila.id}/link`, 'POST'); await go(`/l/${t}`); if (!(await p.getByText('Back to today').count())) await p.getByRole('button', { name: 'Day after' }).click(); const x = await see('11-guest', true); assert.match(x, /Day 1 of 7/); assert.match(x, /Welcome circle/); });
await step('Teacher link', async () => { const s = (await api('/staff'))[0]; const { token: t } = await api(`/staff/${s.id}/link`, 'POST'); await go(`/l/${t}`); if (!(await p.getByText('Back to today').count())) await p.getByRole('button', { name: 'Day after' }).click(); const x = await see('12-teacher', true); assert.match(x, /3 guests/); });
for (const [n, d, view] of [['sheet-first', 1], ['sheet-middle', 3], ['sheet-last', 7], ['teachers', 1, 'therapist'], ['kitchen', 1, 'kitchen']]) await step(n, async () => {
  const r = await raw(`/daily-schedule-pdf?date=${at(d)}${view ? `&view=${view}` : ''}`); assert.equal(r.status, 200); const f = `${PDF}/yoga-${n}.pdf`; writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  const text = execFileSync('pdftotext', ['-layout', f, '-']).toString(); for (const m of new Set(text.match(WRONG) ?? [])) found.push([n, m.trim()]);
  execFileSync('pdftoppm', ['-png', '-r', '70', '-f', '1', '-l', '1', '-singlefile', f, `${OUT}/${n}`]);
});
console.log('page errors', errors); for (const [w, t] of found) console.log(`${w}: ${t}`);
await b.close();
