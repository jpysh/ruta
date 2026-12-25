// E2E_BASE_URL=http://localhost:8123 node scripts/uat-group-timetable.mjs — a retreat leader's week kept on their group and
// copied to the next one, at 375x812 and at 200% text. On a throwaway example centre; made-up guests, TEXT=200 for large text.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const APP = process.env.E2E_BASE_URL;
if (!APP || APP.includes(':8080')) throw new Error('Name a throwaway stack in E2E_BASE_URL; this adds guests to it.');
const big = process.env.TEXT === '200';
const OUT = process.env.OUT || 'docs/design/uat/2026-12-24-group-timetable'; mkdirSync(OUT, { recursive: true });
let token;
const raw = (path, method = 'GET', body) => fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
const api = async (path, ...a) => { const r = await raw(path, ...a); const t = await r.text(); if (!r.ok) throw new Error(`${path} ${r.status} ${t}`); return t ? JSON.parse(t) : null; };
({ token } = await api('/auth/login', 'POST', { email: 'admin@example.com', password: 'demo1234' }));
const at = (n) => new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
const [OLD, NEW] = ['Specimen Retreat A', 'Specimen Retreat B'];
for (const p of (await api('/patients')).filter((x) => x.name.startsWith('Specimen'))) await raw(`/patients/${p.id}`, 'DELETE');
for (const e of (await api('/program-events')).filter((x) => x.group_name?.startsWith('Specimen'))) await raw(`/program-events/${e.id}`, 'DELETE');
for (const [n, g, a, b] of [['Specimen Nila', OLD, 40, 46], ['Specimen Omar', OLD, 40, 46], ['Specimen Pia', NEW, 60, 64], ['Specimen Ravi', NEW, 60, 64]]) await api('/patients', 'POST', { name: n, gender: 'female', group_name: g, stay: { start_date: at(a), end_date: at(b) } });
const staff = (await api('/staff')).filter((s) => s.is_active && s.role !== 'doctor'), rooms = await api('/rooms');
const always = (x, days) => days.every((d) => { const w = x.weekly_schedule || {}; return !Object.keys(w).length || w[new Date(at(d)).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }).toLowerCase()]; });
const span = [40, 41, 42, 43, 44, 45, 46, 60, 61, 62, 63, 64];
const off = await api('/timeoff'), leave = (s) => off.some((o) => o.entity_id === s.id && span.some((d) => [o.date, o.start_date].some((x) => x?.slice(0, 10) === at(d))));
const [lead, other] = staff.filter((s) => always(s, span) && !leave(s)), hall = rooms.find((r) => always(r, span));
const add = (activity_name, start_time, end_time, from_day, to_day, staff_ids = [], room_id = null, is_optional = false) => api('/groups/programme', 'POST', { name: OLD, activity_name, start_time, end_time, from_day, to_day, staff_ids, room_id, is_optional });
await add('Morning sitting', '05:15', '06:00', 1, -1, [lead.id], hall.id);
await add('Silence begins', '05:00', '05:15', 2, 2, [other.id]);
await add('Forest walk', '05:00', '06:30', 6, 6, [other.id]);
await api('/timeoff', 'POST', { entity_type: 'staff', entity_id: lead.id, date: at(62), description: 'Leave' }).catch((e) => console.log('leave', e.message.slice(0, 200)));
// The centre has the leader of the first class at its own talk, on one of the new group's days.
const talk = (await api('/program-events')).find((e) => e.activity_name === 'Centre talk' && e.date?.slice(0, 10) === at(61)); if (talk) await api(`/program-events/${talk.id}`, 'DELETE');
await api('/program-events', 'POST', { activity_name: 'Centre talk', date: at(61), start_time: '05:30', end_time: '06:00', staff_scope: 'custom', staff_ids: [lead.id], staff_id: lead.id, patients_scope: 'none' });
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' });
await ctx.addInitScript(([t, large]) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); if (large) addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '32px'; }); }, [token, big]);
const p = await ctx.newPage(); p.setDefaultTimeout(8000);
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
const see = async (name) => {
  await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/${name}${big ? '-200' : ''}.png` });
  const wide = await p.evaluate(() => [...document.querySelectorAll('[role=dialog] *')].filter((x) => x.getBoundingClientRect().right > innerWidth + 1 && x.getBoundingClientRect().width > 0).length);
  if (wide) console.log(name, 'past the right edge:', wide);
  return p.evaluate(() => ([...document.querySelectorAll('[role=dialog]')].pop() ?? document.body).innerText);
};
let failed = 0;
const step = async (name, f) => { try { await f(); console.log(name, 'pass'); } catch (e) { failed++; console.log(name, `FAIL ${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/fail.png` }).catch(() => {}); } };
const button = (name) => p.getByRole('button', { name }).last();
const open = async (g) => { await p.goto(`${APP}/admin/patients`); await p.getByRole('button', { name: /^Groups/ }).click({ timeout: 20000 }); await p.getByText(g).first().click(); await p.getByText('Programme for everyone').waitFor(); };
await step('A class of the group with its day, leader and room', async () => {
  await open(OLD); await button(/^Add a class/).click(); await p.getByLabel('What', { exact: true }).fill('Closing circle');
  await p.getByLabel(/^From/).last().selectOption('06:15'); await p.getByLabel(/^To/).last().selectOption('06:45');
  await button('Some days').click(); await p.getByLabel('First day').selectOption('-1');
  await p.getByLabel(/^Led by/).selectOption(other.id); await p.getByLabel(/^Room/).selectOption(hall.id); await see('1-class');
  await button('Add the class').click(); await p.getByText('Programme for everyone').waitFor(); const t = await see('2-group');
  assert.match(t, /Closing circle\s+Last day · 06:15–06:45/);
});
await step('Someone not free is refused with the reason', async () => {
  await button(/^Add a class/).click(); await p.getByLabel('What', { exact: true }).fill('Late sitting'); await p.getByLabel(/^From/).last().selectOption('05:30'); await p.getByLabel(/^To/).last().selectOption('06:30');
  await p.getByLabel(/^Led by/).selectOption(lead.id); await button('Add the class').click(); await p.getByText('Not saved').waitFor(); assert.match(await see('3-refused'), /has Morning sitting/);
});
await step('The week shown on the new dates before it is saved', async () => {
  await open(NEW); await button(/^Copy an earlier/).click(); await p.getByLabel(/^From/).last().selectOption(OLD); await p.getByText(/^Copy \d/).last().waitFor(); const t = await see('4-copy');
  assert.match(t, /has Centre talk on .*Left empty/); assert.match(t, /Not copied: the group stays 5 days/); assert.match(t, /Copy 3 classes/);
});
await step('Copied, then undone', async () => {
  await button('Copy 3 classes').click(); await p.getByText(/3 classes copied/).waitFor(); await see('5-copied');
  await p.getByRole('button', { name: 'Undo' }).click(); await p.waitForTimeout(1500);
  assert.equal((await api('/groups')).find((g) => g.name === NEW).programme.length, 0);
});
await step('Copied again, and the missing leader given', async () => {
  await open(NEW); await button(/^Copy an earlier/).click(); await p.getByLabel(/^From/).last().selectOption(OLD); await button('Copy 3 classes').click(); await p.getByText(/3 classes copied/).waitFor();
  await p.locator('[role=dialog]').last().getByText('Morning sitting').click(); await p.getByLabel(/^Led by/).selectOption(other.id); await see('6-change');
  await button('Save the class').click(); await p.getByText('Programme for everyone').waitFor(); assert.match(await see('7-done'), new RegExp(`Morning sitting\\s+Every day · 05:15–06:00 · ${other.name}`));
});
await step('Classes and events keeps the centre round only', async () => { await p.goto(`${APP}/admin/events`); await p.waitForTimeout(1200); assert.doesNotMatch(await p.locator('body').innerText(), /Morning sitting/); });
if (!big) {
  await step('Guest link', async () => { const g = (await api('/patients')).find((x) => x.name === 'Specimen Pia'); const { token: t } = await api(`/patients/${g.id}/link`, 'POST'); const l = await (await fetch(`${APP}/api/public/link/${t}?date=${at(64)}`)).text(); assert.match(l, /Closing circle/); });
  for (const [n, d] of [['first', 60], ['last', 64]]) await step(`Printed sheet, ${n} day`, async () => {
    const r = await raw(`/daily-schedule-pdf?date=${at(d)}`); assert.equal(r.status, 200); const f = `${process.env.PDF || '.'}/group-${n}.pdf`; writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    const t = execFileSync('pdftotext', ['-layout', f, '-']).toString(); assert.match(t, /Morning sitting/); assert.equal(/Closing circle/.test(t), n === 'last');
    execFileSync('pdftoppm', ['-png', '-r', '80', '-f', '1', '-l', '1', '-singlefile', f, `${OUT}/sheet-${n}`]);
  });
}
await step('Dates moved onto a taken leader: said on the sheet; a removed class comes back whole', async () => {
  await api('/program-events', 'POST', { activity_name: 'Centre talk', date: at(71), start_time: '05:30', end_time: '06:00', staff_scope: 'custom', staff_ids: [other.id], staff_id: other.id, patients_scope: 'none' });
  await open(NEW); await p.getByLabel('Group arrives').fill(at(70)); await button(/^Move \d/).click(); await p.getByText(/to check after the move/).waitFor(); await p.waitForTimeout(700);
  const [said, over] = [await p.getByRole('alert').boundingBox(), await p.locator('[data-sonner-toast]').filter({ hasText: /moved/ }).boundingBox()]; assert.ok(over.y + over.height <= said.y + 20 || over.y >= said.y + said.height, 'the Undo message covers the warning'); assert.match(await see('8-moved'), /has Centre talk on/);
  const were = (await api('/groups')).find((g) => g.name === NEW).programme;
  await p.locator('[role=dialog]').last().getByText('Morning sitting', { exact: true }).click(); await button('Remove it from the programme').click(); await p.getByRole('button', { name: 'Undo' }).last().click(); await p.waitForTimeout(1500);
  assert.deepEqual((await api('/groups')).find((g) => g.name === NEW).programme, were);
});
console.log('page errors', errors, failed ? `${failed} FAILED` : 'all pass'); await b.close(); process.exit(failed ? 1 : 0);
