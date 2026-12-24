// node scripts/uat-1428-photo.mjs — a made-up prescription is added from the card, opened, removed and put back, at 375x812 (#1428).
// E2E_BASE_URL picks the stack. A made-up patient, taken away again.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const APP = process.env.E2E_BASE_URL || 'http://localhost:8080';
const OUT = 'docs/design/uat/2026-12-24-prescription-photo-1428';
mkdirSync(OUT, { recursive: true });
const api = async (method, path, body, token) => { const r = await fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) }); return r.json(); };
const { token } = await api('POST', '/auth/login', { email: 'admin@example.com', password: 'demo1234' });
const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + n * 86400000));
const made = await api('POST', '/patients', { name: 'Specimen Ida Berg', gender: 'female', stay: { start_date: day(0), end_date: day(14) } }, token);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
try {
  // A photo as big as a phone takes, 3000 by 4000.
  const draw = await b.newPage({ viewport: { width: 750, height: 1000 }, deviceScaleFactor: 4 });
  await draw.setContent(`<body style="font:20px Georgia;padding:50px;background:#fffef5"><h2>Specimen Clinic</h2><p>Patient: Specimen Ida Berg</p><p>Abhyanga daily for 7 days</p><p>Shirodhara 5 days</p><p>Diet: light, no dairy</p><p style="font-family:cursive">Dr A. Specimen</p>`);
  const photo = await draw.screenshot({ type: 'jpeg', quality: 95 }); await draw.close();
  const p = await (await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })).newPage();
  p.setDefaultTimeout(12000);
  await p.addInitScript((k) => { localStorage.setItem('authToken', k); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  const shot = async (n) => { await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/${n}.png` }); };
  await p.goto(`${APP}/admin/patients`);
  await p.getByRole('button', { name: /^Specimen Ida Berg/ }).first().click();
  const row = p.getByRole('button', { name: /^Prescription/ }).last();
  await row.scrollIntoViewIfNeeded(); await shot('1-on-the-card');
  await row.click();
  await p.getByText('No prescription kept for this stay yet.').waitFor(); await shot('2-camera-or-file');
  const input = p.locator('input[aria-label="Choose a file"]').last();
  await input.setInputFiles({ name: 'rx.jpg', mimeType: 'image/jpeg', buffer: photo });
  await p.getByRole('img', { name: 'This stay, page 1' }).waitFor(); await shot('3-kept');
  const pages = await api('GET', `/patients/${made.id}/prescriptions`, null, token);
  const size = (await (await fetch(`${APP}/api/patients/${made.id}/prescriptions/${pages[0].id}`, { headers: { Authorization: `Bearer ${token}` } })).arrayBuffer()).byteLength;
  console.log('photo', Math.round(photo.length / 1024), 'kB, kept as', Math.round(size / 1024), 'kB');
  await p.getByRole('button', { name: 'Remove', exact: true }).last().click();
  await p.locator('[data-sonner-toast]').getByRole('button', { name: 'Undo' }).click();
  await p.getByRole('img', { name: 'This stay, page 1' }).waitFor(); console.log('removed and put back');
  await p.setViewportSize({ width: 375, height: 812 });
  console.log('sideways scroll:', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth));
} finally {
  await b.close();
  await api('POST', `/patients/${made.id}/remove`, {}, token);
}
