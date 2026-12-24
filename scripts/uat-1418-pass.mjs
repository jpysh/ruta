// E2E_BASE_URL=http://localhost:8397 node scripts/uat-1418-pass.mjs — Patients and Settings at 375x812, normal and 200% text (#1418).
// Only on a throwaway stack: it adds made-up guests with no room. BEFORE=1 takes the pictures on an old build and checks nothing.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const APP = process.env.E2E_BASE_URL, BEFORE = !!process.env.BEFORE;
if (!APP || APP.includes(':8080')) throw new Error('Name a throwaway stack in E2E_BASE_URL.');
const OUT = process.env.OUT || 'docs/design/uat/2026-12-24-patients-settings';
mkdirSync(OUT, { recursive: true });
let token;
const api = async (path, method = 'GET', body) => { const r = await fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) }); return r.json(); };
({ token } = await api('/auth/login', 'POST', { email: 'admin@example.com', password: 'demo1234' }));
const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const names = ['Specimen Maria', 'Specimen Raj', 'Specimen Ida', 'Specimen Tom'];
let mine = (await api('/patients')).filter((p) => names.includes(p.name));
if (!mine.length) for (const name of names) mine.push(await api('/patients', 'POST', { name, gender: 'female', on_site: true, stay: { start_date: day(0), end_date: day(13) } }));
const { token: link } = await api(`/patients/${mine[0].id}/link`, 'POST');
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const open = async (path, big = false) => {
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript(([t, l]) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); if (l) document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%'; }); }, [token, big]);
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  await p.goto(`${APP}${path}`); await p.waitForLoadState('networkidle', { timeout: 20000 });
  return p;
};
const tag = BEFORE ? 'before' : 'after';
const shot = async (p, name) => { await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/${name}-${tag}.png` }); };
const check = (ok, why) => { console.log(`  ${ok ? 'yes' : 'NO'}: ${why}`); if (!BEFORE) assert.ok(ok, why); };
const toastOpen = (p) => p.locator('[data-sonner-toast]').getByRole('button', { name: 'Open' });
const steps = {
  async noRoom() {
    const p = await open('/admin/schedule');
    await p.getByRole('button', { name: 'Menu', exact: true }).click();
    await p.getByRole('button', { name: /need you/ }).first().click();
    const sheet = p.getByRole('dialog').last();
    await sheet.getByText(/no guest room/i).first().evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await shot(p, '1-no-room');
    check(await sheet.getByText(/no guest room/i).count() === 1, 'guests with no room are one row');
    await sheet.getByText(/no guest room/i).first().locator('xpath=ancestor::*[.//button][1]').getByRole('button', { name: /^Show/ }).first().click();
    await sheet.getByText(names[0], { exact: false }).first().waitFor(); await shot(p, '1b-no-room-shown');
  },
  async settingsUnsaved() {
    const p = await open('/admin/settings');
    await p.getByRole('button', { name: /^Centre and letterhead/ }).click();
    await p.getByLabel('Centre name').fill('Typed Not Saved');
    await p.keyboard.press('Escape'); await shot(p, '2-settings-unsaved');
    check(!/Typed Not Saved/.test(await p.getByRole('button', { name: /^Centre and letterhead/ }).innerText()), 'an unsaved name is not shown as saved');
    if (await toastOpen(p).count()) await toastOpen(p).click();
    check(await p.getByLabel('Centre name').count() === 1 && await p.getByLabel('Centre name').inputValue() === 'Typed Not Saved', 'Open brings it back');
    check((await api('/settings')).centre_name !== 'Typed Not Saved', 'nothing was saved');
  },
  async details() {
    const p = await open('/admin/patients');
    await p.getByText(names[0], { exact: true }).first().click();
    await p.getByRole('button', { name: /^Details/ }).first().click();
    const name = p.getByRole('dialog').last().getByLabel(/^(Full )?name/i).first();
    await name.fill('Specimen Maria Typed');
    await p.keyboard.press('Escape'); await shot(p, '3-details-closed');
    const kept = await toastOpen(p).count() > 0;
    check(kept, 'typed details are kept');
    if (kept) { await toastOpen(p).click(); await p.waitForTimeout(800); check(await name.inputValue() === 'Specimen Maria Typed', 'Open brings the typing back'); await shot(p, '3b-details-reopened'); }
    check((await api('/patients')).some((x) => x.name === names[0]), 'nothing was saved');
    const q = await open('/admin/patients');
    await q.getByText(names[0], { exact: true }).first().click(); await q.getByRole('button', { name: /^Details/ }).first().click(); await q.waitForTimeout(800);
    await q.keyboard.press('Escape'); await q.waitForTimeout(500);
    check(await q.locator('[data-sonner-toast]').count() === 0, 'closing untouched details says nothing');
  },
  async linkWeek() {
    for (const big of [false, true]) {
      const p = await open(`/l/${link}`, big);
      const week = p.getByRole('group', { name: 'Week' }); await week.scrollIntoViewIfNeeded();
      await shot(p, `4-link-week-${big ? '200' : '100'}`);
      const box = await week.getByRole('button').evaluateAll((s) => s.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, e.scrollWidth <= e.clientWidth + 1]; }));
      check(box.length === 7 && box.every(([l, , fits], i) => fits && (!i || l >= box[i - 1][1])), `no day runs into the next at ${big ? 200 : 100}%`);
      check(await week.evaluate((e) => e.getBoundingClientRect().right <= innerWidth), 'the week is not wider than the phone');
    }
  },
  async arrows() { const p = await open('/admin/settings', true); await shot(p, '5-settings-200'); console.log('  screens:', await p.evaluate(() => (Math.max(...[...document.querySelectorAll('*')].map((e) => e.scrollHeight)) / innerHeight).toFixed(1))); },
};
let bad = 0;
await Promise.all(Object.entries(steps).filter(([k]) => !process.argv[2] || k === process.argv[2]).map(async ([k, f]) => { try { await f(); console.log('ok', k); } catch (e) { bad++; console.log('FAIL', k, String(e.message).slice(0, 400)); } }));
await b.close(); process.exit(bad ? 1 : 0);
