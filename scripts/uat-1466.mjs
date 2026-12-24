// E2E_BASE_URL=http://localhost:8103 node scripts/uat-1466.mjs — small fixes from a receptionist's day (#1466), 375x812. Throwaway stack only.
import { chromium } from '@playwright/test';
const APP = process.env.E2E_BASE_URL;
if (!APP || APP.includes(':8080')) throw new Error('Name a throwaway stack in E2E_BASE_URL.');
const OUT = 'docs/design/uat/2026-12-24-receptionist-small';
let token;
const api = async (path, method = 'GET', body) => (await fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) })).json();
({ token } = await api('/auth/login', 'POST', { email: 'admin@example.com', password: 'demo1234' }));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: (await api('/settings')).timezone || 'Asia/Kolkata' }).format(new Date());
const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
// A pair with one partner on leave tomorrow, so the other's link has something to mark.
const list = await api(`/appointments?date=${tomorrow}`);
const pair = (list.appointments ?? list).find((a) => a.co_staff_ids?.length && a.status !== 'cancelled');
await api('/timeoff', 'POST', { entity_type: 'staff', entity_id: pair.co_staff_ids[0], date: tomorrow, description: 'Sick', plan: false });
const link = await api(`/staff/${pair.staff_id}/link`, 'POST');
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
await ctx.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
const p = await ctx.newPage(); p.setDefaultTimeout(8000);
const shot = async (n) => { await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/${n}.png` }); };
await p.goto(`${APP}/admin/schedule?date=${today}`); await p.waitForLoadState('networkidle');
await shot('1-day-leaving');
await p.getByText('Leaving ·').locator('button').first().click(); await shot('2-card-from-leaving');
await p.goto(`${APP}/admin/patients`); await p.waitForLoadState('networkidle');
await p.getByText('Leaving tomorrow').scrollIntoViewIfNeeded(); await shot('3-leaving-tomorrow');
const url = link.url ?? link.link ?? `/l/${link.token}`;
await p.goto(`${new URL(url, APP).pathname.replace(/^/, APP)}?date=${tomorrow}`); await p.waitForLoadState('networkidle');
await p.getByText('OFF: needs someone', { exact: false }).first().scrollIntoViewIfNeeded(); await shot('4-link-partner-off');
await b.close();
