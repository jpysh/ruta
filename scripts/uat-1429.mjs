// node scripts/uat-1429.mjs — the patient's own face on their card, at 375x812 (#1429). The face is a drawing; its patient is removed after.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const APP = process.env.E2E_BASE_URL || 'http://localhost:8080', OUT = 'docs/design/uat/2026-12-24-face-1429';
mkdirSync(OUT, { recursive: true });
const { token } = await (await fetch(`${APP}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const made = await (await fetch(`${APP}/api/patients`, { method: 'POST', headers, body: JSON.stringify({ name: 'Maria Lopez Example', gender: 'female', stay: { start_date: today, end_date: today } }) })).json();
const b = await chromium.launch();
try {
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript((t) => { localStorage.setItem('authToken', t); localStorage.setItem('authRole', 'Admin'); localStorage.setItem('authUser', 'admin@example.com'); }, token);
  const p = await ctx.newPage();
  const shot = async (name) => { await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/${name}.png` }); };
  // An upright picture, as a phone takes it, with the face in its upper part.
  await p.setContent('<meta name="viewport" content="width=device-width"><style>body{margin:0}</style><svg xmlns="http://www.w3.org/2000/svg" width="375" height="600"><rect width="375" height="600" fill="#b9d3c2"/><ellipse cx="187" cy="560" rx="150" ry="170" fill="#3f6f55"/><circle cx="187" cy="230" r="105" fill="#4a2f22"/><circle cx="187" cy="250" r="85" fill="#d9a67e"/><circle cx="157" cy="240" r="8"/><circle cx="217" cy="240" r="8"/><path d="M150 285q37 35 74 0" fill="none" stroke="#7a3b2a" stroke-width="7"/></svg>');
  const picture = await p.screenshot({ clip: { x: 0, y: 0, width: 375, height: 600 } });
  await p.goto(`${APP}/admin/patients`);
  await p.getByRole('button', { name: /^Maria Lopez Example/ }).click(); await shot('1-initials');
  await p.getByRole('button', { name: /^Add a photo of/ }).click(); await shot('2-choose');
  await p.getByLabel('Choose a photo', { exact: true }).setInputFiles({ name: 'face.png', mimeType: 'image/png', buffer: picture });
  await p.getByRole('img', { name: /^Photo of/ }).waitFor(); await shot('3-large');
  await p.getByRole('button', { name: 'Close' }).last().click(); await shot('4-card');
} finally {
  await b.close();
  await fetch(`${APP}/api/patients/${made.id}`, { method: 'DELETE', headers });
}
