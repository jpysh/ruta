// E2E_BASE_URL=http://localhost:8397 node scripts/uat-1418.mjs — setup and forms at 375x812 (#1418).
// Only on a throwaway stack that still shows the example: the last part makes the centre "ours". Made-up people only.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const APP = process.env.E2E_BASE_URL;
if (!APP || APP.includes(':8080')) throw new Error('Name a throwaway stack in E2E_BASE_URL; this replaces its example.');
const OUT = 'docs/design/uat/2026-12-24-setup-forms-1418';
mkdirSync(OUT, { recursive: true });
let token;
const api = async (path, method = 'GET', body) => { const r = await fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) }); return r.json(); };
({ token } = await api('/auth/login', 'POST', { email: 'admin@example.com', password: 'demo1234' }));
assert.equal((await api('/settings')).demo_data, true, 'This stack no longer shows the example.');
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const open = async (path, big = false) => {
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript(([t, l]) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); if (l) document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%'; }); }, [token, big]);
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  await p.goto(`${APP}${path}`); await p.waitForLoadState('networkidle', { timeout: 20000 });
  return p;
};
const shot = async (p, name) => { await p.waitForTimeout(450); await p.screenshot({ path: `${OUT}/${name}.png` }); };
const steps = {
  async backups() {
    const p = await open('/admin/settings');
    await p.getByRole('button', { name: /^Backups/ }).first().click();
    await shot(p, '1-backups');
    await p.getByText('ten minutes after the app starts.', { exact: false }).last().waitFor({ timeout: 5000 });
  },
  async events() { const p = await open('/admin/events'); await p.getByRole('heading', { name: 'Classes and events' }).waitFor({ timeout: 5000 }); await shot(p, '2-classes-and-events'); },
  async leave() {
    const who = await api('/staff', 'POST', { name: 'Specimen Nia', role: 'therapist', gender: 'female', specializations: [], weekly_schedule: {} });
    const p = await open('/admin/timeoff');
    await p.getByRole('button', { name: /^Mark|not available|Add/i }).last().click();
    await p.getByPlaceholder('Type a name').fill('Specimen');
    await p.getByText('Specimen Nia', { exact: true }).click();
    await p.getByRole('button', { name: /^Next/ }).click();
    await p.getByText('Nothing is booked', { exact: false }).waitFor({ timeout: 5000 });
    await shot(p, '3-leave-nothing-booked');
    assert.equal(await p.getByRole('button', { name: /fix/i }).count(), 0, 'the form still offers to fix');
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    await p.getByText('Nothing needed moving').waitFor({ timeout: 5000 });
    await shot(p, '4-leave-saved');
    await api(`/staff/${who.id}`, 'DELETE');
  },
  async newPatient() {
    const twin = (await api('/patients'))[0].name;
    const p = await open('/admin/patients');
    await p.getByRole('button', { name: 'New patient', exact: true }).first().click();
    const name = p.getByRole('dialog').locator('textarea').first();
    await name.fill(` ${twin.toUpperCase()} `);
    await p.getByText(`There is already a ${twin}`).waitFor();
    await shot(p, '10-same-name');
    await name.fill('Specimen New'); assert.equal(await p.getByText('There is already a').count(), 0);
  },
  async list() {
    const p = await open('/admin/patients');
    await p.getByRole('button', { name: 'New patient', exact: true }).first().click();
    await p.getByRole('button', { name: /^Many at once/ }).click();
    await p.getByLabel('Message or list').fill('Specimen Maria Fernandez-Wolfeschlegelstein Montgomery, F\t2 Jan 2030\t16 Jan 2030\nSpecimen Raj Das\tM\t3 Jan 2030, 17 Jan 2030');
    await p.getByText('Specimen Raj Das', { exact: true }).waitFor();
    await p.getByText('Ready').scrollIntoViewIfNeeded(); await shot(p, '11-pasted-list');
    assert.equal(await p.getByRole('dialog').evaluate((d) => [...d.querySelectorAll('*')].some((e) => e.getBoundingClientRect().right > 376)), false, 'a pasted row runs off the edge');
  },
  async large() { const p = await open('/admin/patients', true); await shot(p, '5-large-text-list'); await p.goto(`${APP}/admin/schedule`); await p.waitForLoadState('networkidle', { timeout: 20000 }); await p.mouse.wheel(0, 900); await shot(p, '6-large-text-day'); },
  async normal() { const p = await open('/admin/patients'); await shot(p, '7-normal-text-list'); assert.equal(await p.locator('[data-kit=bar-band]').evaluate((e) => e.offsetHeight), 0, 'the band shows at normal text'); },
};
let failed = 0;
const run = async (name, f) => { try { await f(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${String(e.message).split('\n').slice(0, 4).join(' ')}`); } };
await Promise.all(Object.entries(steps).map(([n, f]) => run(n, f)));
if (!failed) await run('make it mine', async () => {
  const p = await open('/setup/mine');
  await p.getByLabel('Centre name').fill('Specimen Centre');
  await p.getByLabel('Opens').selectOption('07:00'); await p.getByLabel('Closes').selectOption('19:00');
  await shot(p, '8-setup-hours');
  await p.getByLabel('Doctors').fill('Dr Specimen Asha'); await p.getByRole('button', { name: 'Woman', exact: true }).first().click();
  await p.getByLabel('Therapists').fill('Specimen Ravi'); await p.getByRole('button', { name: 'Man', exact: true }).nth(1).click();
  await p.getByRole('button', { name: 'Continue' }).click(); await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByRole('button', { name: 'Finish without patients' }).click();
  await p.waitForURL(/schedule/, { timeout: 30000 });
  const s = await api('/settings');
  assert.deepEqual([s.opening_time, s.closing_time], ['07:00', '19:00']);
  const q = await open('/admin/settings');
  await q.getByRole('button', { name: /^Packages and accommodation/ }).first().click();
  await q.getByText('Standard rooms').waitFor({ timeout: 5000 });
  await q.getByText('Standard rooms').scrollIntoViewIfNeeded(); await shot(q, '9-accommodation');
});
await b.close();
process.exit(failed ? 1 : 0);
