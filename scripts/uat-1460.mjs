// E2E_BASE_URL=http://localhost:8103 APPT=<id> DAY=<yyyy-mm-dd> node scripts/uat-1460.mjs — why half a day has no time (#1460).
// On a throwaway stack: APPT is a two-therapist treatment whose second therapist leaves at 13:00 that day.
import { chromium } from '@playwright/test';
const { E2E_BASE_URL: APP, APPT, DAY } = process.env;
if (!APP || APP.includes(':8080')) throw new Error('Name a throwaway stack in E2E_BASE_URL.');
const { token } = await (await fetch(`${APP}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
await ctx.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
const p = await ctx.newPage(); p.setDefaultTimeout(8000);
await p.goto(`${APP}/admin/schedule?date=${DAY}`); await p.waitForLoadState('networkidle');
await p.locator(`[data-appt="${APPT}"]`).first().click();
await p.getByRole('dialog').getByText('When', { exact: true }).click();
await p.getByText('No time this', { exact: false }).waitFor();
await p.screenshot({ path: 'docs/design/uat/2026-12-24-move-times-why/1-move.png' });
await b.close();
