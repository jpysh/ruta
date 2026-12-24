// node scripts/uat-1428-paper.mjs — a printed prescription from the guest's card to booked, at 375x812 (#1428): a first plan, a paper with a
// line left blank, someone else's name on it, a page nothing can be read from, and one Undo. E2E_BASE_URL picks the stack; a made-up patient, taken away again.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const APP = process.env.E2E_BASE_URL || 'http://localhost:8080';
const OUT = 'docs/design/uat/2026-12-24-fill-from-paper-1428';
mkdirSync(OUT, { recursive: true });
const api = async (method, path, body, token) => { const r = await fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) }); return r.json(); };
const { token } = await api('POST', '/auth/login', { email: 'admin@example.com', password: 'demo1234' });
const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + n * 86400000));
const made = await api('POST', '/patients', { name: 'Specimen Ida Berg', gender: 'female', food_limits: 'No dairy', stay: { start_date: day(0), end_date: day(14) } }, token);
const nasya = (await api('GET', '/therapies', null, token)).find((t) => t.name === 'Nasya');
await api('PUT', `/patients/${made.id}`, { treatment_limits: { rest_days: [], not_for: [{ therapy_id: nasya.id, why: 'a cold' }] } }, token);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
try {
  const draw = await b.newPage({ viewport: { width: 750, height: 1000 }, deviceScaleFactor: 3 });
  const paper = async (body, font = 'Arial') => { await draw.setContent(`<body style="font:22px ${font};padding:50px;background:#fffef5">${body}`); return { name: 'rx.jpg', mimeType: 'image/jpeg', buffer: await draw.screenshot({ type: 'jpeg', quality: 90 }) }; };
  const row = (c) => `<tr>${c.map((x) => `<td>${x}</td>`).join('')}</tr>`;
  const printed = (name) => paper(`<h2>Specimen Clinic</h2><p>Patient Name: ${name}</p><table border=1 cellpadding=10 style="border-collapse:collapse;width:100%">${[['Therapy', 'Days'], ['Abhyangam', '7'], ['Sirodhara', '5'], ['Nasyam', '3']].map(row).join('')}</table><p>Kati Basti alternate days</p><h3>Medicines</h3><p>Triphala tablet 2 at night x 14 days</p><p>Diet: Sattvic diet</p><p>Dr A. Specimen</p>`);
  const [ours, theirs, scrawl] = [await printed('Ida Berg'), await printed('Omar Haddad'), await paper('<svg width=600 height=500><path d="M20 80 q40 -60 60 0 t60 0 t60 10 t70 -20 M30 200 q30 -70 70 0 t50 0 t90 20 M20 320 q60 -40 70 10 t80 0" stroke="#223" stroke-width=4 fill=none /></svg>')];
  await draw.close();
  const p = await (await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })).newPage();
  p.setDefaultTimeout(20000);
  await p.addInitScript((k) => { localStorage.setItem('authToken', k); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  const shot = async (n) => { await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/${n}.png` }); if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) console.log('SIDEWAYS SCROLL', n); };
  await p.goto(`${APP}/admin/patients`);
  await p.getByRole('button', { name: /^Specimen Ida Berg/ }).first().click();
  const open = p.getByRole('button', { name: /^Prescription/ }).last(), file = p.locator('input[aria-label="Choose a file"]').last(), sheet = p.getByRole('dialog').last();
  await open.waitFor();
  let taps = 0; const from = Date.now();
  await open.click(); taps++; await file.setInputFiles(ours); taps += 2;
  await sheet.getByText('Reading the paper…').waitFor(); await shot('1-reading');
  await sheet.getByText(/^Printed lines are filled in below/).waitFor(); console.log('filled after', (Date.now() - from) / 1000, 's');
  await p.waitForTimeout(800); await shot('2-filled');
  await sheet.getByText('Prescribed by', { exact: true }).scrollIntoViewIfNeeded(); await shot('3-left-blank-and-diet');
  await sheet.getByText('Food limits still come first').waitFor();
  await sheet.getByRole('button', { name: /^Book all/ }).click(); taps++;
  const toast = p.locator('[data-sonner-toast]').filter({ hasText: /^Booked/ }), others = sheet.getByRole('button', { name: /^Book the other/ });
  await toast.or(others).first().waitFor();
  if (await others.isVisible()) { await shot('4-named-days'); await others.click(); taps++; await toast.waitFor(); }
  console.log('card to booked:', taps, 'taps,', (Date.now() - from) / 1000, 's |', (await toast.innerText()).replace(/\n/g, ' '));
  await shot('5-booked');
  const booked = async () => { const c = {}; for (const a of await api('GET', `/appointments?patient_id=${made.id}`, null, token)) { const n = a.Therapy?.name ?? a.therapy_id; c[n] = (c[n] ?? 0) + 1; } return JSON.stringify(c); };
  console.log('booked:', await booked()); await toast.getByRole('button', { name: 'Undo' }).click(); await p.waitForTimeout(1500); console.log('after Undo:', await booked());
  for (const [n, f, says] of [['6-another-name', theirs, /The paper names Omar Haddad/], ['7-handwriting', scrawl, /could not be read/]]) {
    await open.click(); await file.setInputFiles(f); const t = Date.now(); await sheet.getByText(says).first().waitFor(); console.log(n, (Date.now() - t) / 1000, 's'); await shot(n);
    await p.keyboard.press('Escape'); await p.waitForTimeout(500);
  }
} finally { await b.close(); await api('POST', `/patients/${made.id}/remove`, {}, token); }
