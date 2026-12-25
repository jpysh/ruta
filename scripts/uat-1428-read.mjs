// node scripts/uat-1428-read.mjs — made-up printed prescriptions in different layouts, photographed badly, and how many of their lines
// the reader gets right, leaves blank or gets wrong (#1428). A wrong line is worse than a blank one. E2E_BASE_URL picks the stack.
// Each turn of the picture the phone sent is timed: phone + server. UAT_SAVE=folder keeps those pictures, to time Tesseract on each alone; UAT_ONLY=grainy
// reads only the papers with that in their name, UAT_SEED=11 grains them another way: one way of falling proves little.
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fold, readPaper } from '../server/src/prescription.ts';
const APP = process.env.E2E_BASE_URL || 'http://localhost:8080';
const api = async (method, path, body, token) => { const r = await fetch(`${APP}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) }); return r.json(); };
const { token } = await api('POST', '/auth/login', { email: 'admin@example.com', password: 'demo1234' });
const therapies = await api('GET', '/therapies', null, token), diets = await api('GET', '/diet-templates', null, token);
const made = await api('POST', '/patients', { name: 'Specimen Ida Berg', gender: 'female' }, token);
const head = (s = '') => `<h2>Specimen Ayurveda Clinic</h2><p>12 Example Road · Reg. No. TEST-0000</p><p>Patient Name: Ida Berg &nbsp; Age: 44 &nbsp; Date: 03/06/2030</p>${s}`;
const sign = '<p style="margin-top:60px">Dr A. Specimen, BAMS</p>';
const table = (rows, border = 1) => `<table ${border ? 'border=1' : ''} cellpadding=10 style="border-collapse:collapse;width:100%">${rows.map((r, i) => `<tr>${r.map((c) => (i ? `<td>${c}</td>` : `<th align=left>${c}</th>`)).join('')}</tr>`).join('')}</table>`;
// [name, look, html, the lines a reader could fill, the diet, how it was photographed]. `leave` lines must stay blank.
const PAPERS = [
  ['numbered list', 'Georgia', `${head()}<h3>Treatment advised</h3><p>1. Abhyanga - 7 days</p><p>2. Shirodhara - 5 days</p><p>3. Kati Vasti - 3 days</p><p>Diet: Sattvic diet</p>${sign}`, { Abhyanga: 7, Shirodhara: 5, 'Kati Vasti': 3 }, 'General sattvic plan', {}],
  ['ruled table', 'Arial', `${head()}${table([['Therapy', 'Days'], ['Abhyangam', '14'], ['Sirodhara', '7'], ['Njavarakizhi', '7'], ['Nasyam', '5']])}${sign}`, { Abhyanga: 14, Shirodhara: 7, Njavarakizhi: 7, Nasya: 5 }, null, {}],
  ['table with minutes', 'Verdana', `${head()}${table([['Procedure', 'Time', 'Duration'], ['Udwarthanam', '45 min', '10 days'], ['Bashpa Swedana', '20 min', '10 days'], ['Janu Basti', '45 min', '7 days']])}<p>Diet: Sthaulya</p>${sign}`, { Udvartana: 10, 'Bashpa Sweda': 10, 'Janu Vasti': 7 }, 'Weight and metabolism (sthaulya)', { turn: 2 }],
  ['daily, with a duration', 'Times New Roman', `${head()}<p>Duration: 14 days</p><p>Abhyanga daily</p><p>Bashpa Sweda daily</p><p>Shirodhara x 7 days</p><p>Greeva Basti x 5 days</p>${sign}`, { Abhyanga: 14, 'Bashpa Sweda': 14, Shirodhara: 7, 'Greeva Vasti': 5 }, null, { shadow: 1 }],
  ['with oils', 'Georgia', `${head()}<h3>Panchakarma</h3><p>• Abhyanga with Ksheerabala oil for 7 days</p><p>• Kati Basti with Sahacharadi oil for 7 days</p><p>• Shirodhara with Brahmi oil for 5 days</p>${sign}`, { Abhyanga: 7, 'Kati Vasti': 7, Shirodhara: 5 }, null, { blur: 1 }],
  ['therapies and medicines', 'Arial', `${head()}<h3>Medicines</h3><p>Dashamoola kashaya 15 ml twice daily x 7 days</p><p>Triphala tablet 2 at night x 14 days</p><h3>Treatments</h3><p>Pizhichil - 7 days</p><p>Nasya - 7 days</p><p>Diet: light, no dairy</p>${sign}`, { Pizhichil: 7, Nasya: 7 }, null, { turn: -2 }],
  ['joined with plus', 'Verdana', `${head()}<p>Abhyanga + Bashpa Sweda 7 days</p><p>Padabhyanga 3 days</p>${sign}`, { Abhyanga: 7, 'Bashpa Sweda': 7, Padabhyanga: 3 }, null, { noise: 1 }],
  ['letter', 'Times New Roman', `${head()}<p>Dear colleague,</p><p>She has had pain in the lower back for two years.</p><p>Please give her the following:</p><p>Elakizhi for 7 sessions</p><p>Kati Vasti for 7 sessions</p><p>Thank you.</p>${sign}`, { Elakizhi: 7, 'Kati Vasti': 7 }, null, { turn: 90 }],
  ['small print, two columns of facts', 'Arial', `<div style="font-size:15px">${head()}${table([['No', 'Treatment', 'Sessions'], ['1', 'Takradhara', '7 sessions'], ['2', 'Podikizhi', '6 sessions'], ['3', 'Thalam', '7 sessions']], 0)}</div>${sign}`, { Takradhara: 7, Podikizhi: 6, Thalam: 7 }, null, { far: 1 }],
  ['traps: must stay blank', 'Georgia', `${head()}<h3>Past treatments</h3><p>Abhyanga 7 days</p><h3>Treatment</h3><p>Shirodhara alternate days</p><p>Virechana 1 day</p><p>No Udvartana for 7 days</p><p>Kashaya Vasti 200 ml 3 days</p><p>Nasya 5 days</p>${sign}`, { Nasya: 5 }, null, {}, 5],
  ["someone else's, in capitals", 'Courier New', `${head().replace('Ida Berg', 'Omar Haddad')}<p>ABHYANGA : 7 DAYS</p><p>SHIRODHARA : 7 DAYS</p>${sign}`, { Abhyanga: 7, Shirodhara: 7 }, null, { noise: 1, shadow: 1 }],
  ['tilted, blurred and shadowed', 'Arial', `${head()}<p>1) Abhyangam x 10 days</p><p>2) Njavarakizhi x 7 days</p><p>3) Shirovasti x 3 days</p>${sign}`, { Abhyanga: 10, Njavarakizhi: 7, Shirovasti: 3 }, null, { turn: 3, blur: 1, shadow: 1 }],
  ['a handwriting font', 'Bradley Hand, Brush Script MT, cursive', `<p>Abhyanga 7 days</p><p>Shirodhara 5 days</p><p>Kati basti 3 days</p>`, { Abhyanga: 7, Shirodhara: 5, 'Kati Vasti': 3 }, null, { turn: 2 }, 0],
  ['grainy and sideways', 'Arial', `${head()}<h3>Treatment</h3><p>Abhyanga - 9 days</p><p>Shirodhara - 6 days</p><p>Nasya alternate days</p>${sign}`, { Abhyanga: 9, Shirodhara: 6 }, null, { noise: 1, turn: 90 }, 1],
  // This grain, on its side, reads as gibberish with an "x 3" in it before the right turn comes: it once ended the search.
  ['grainy, sideways, gibberish first', 'Arial', `${head()}<h3>Treatment</h3><p>Abhyanga - 9 days</p><p>Shirodhara - 6 days</p><p>Nasya alternate days</p>${sign}`, { Abhyanga: 9, Shirodhara: 6 }, null, { noise: 1, turn: 90, seed: 23 }, 1],
  ['grainy small print', 'Georgia', `<div style="font-size:15px">${head()}<h3>Treatment</h3><p>1. Takradhara - 7 days</p><p>2. Kati Vasti - 4 days</p><p>3. Podikizhi - 11 days</p></div>${sign}`, { Takradhara: 7, 'Kati Vasti': 4, Podikizhi: 11 }, null, { noise: 1 }],
];
/** Two lines that are the same but for a misread letter or two: they share most pairs of letters. */
const alike = (a, b) => { const of = (s) => { const f = fold(s); return new Set([...f].slice(1).map((c, i) => f[i] + c)); }, x = of(a), y = of(b); return 2 * [...x].filter((q) => y.has(q)).length >= 0.6 * (x.size + y.size); };
const SAVE = process.env.UAT_SAVE; if (SAVE) mkdirSync(SAVE, { recursive: true });
const code = stripTypeScriptTypes(readFileSync('src/lib/readPhoto.ts', 'utf8')).replace(/^import .*$/m, `const API_BASE = '${APP}/api';`);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const sum = { right: 0, blank: 0, wrong: 0, lost: 0 }; let traps = 0;
try {
  const p = await b.newPage({ viewport: { width: 820, height: 1160 }, deviceScaleFactor: 2.5 });
  const web = await (await b.newContext({ bypassCSP: true })).newPage(); await web.goto(APP);
  await web.evaluate((t) => { const real = window.fetch; window.sent = []; window.fetch = async (u, o = {}) => {
    const at = performance.now(), res = await real(u, { ...o, headers: { ...o.headers, Authorization: `Bearer ${t}` } }); await res.clone().text();
    window.sent.push({ from: at, to: performance.now(), status: res.status, body: o.body }); return res;
  }; }, token);
  for (const [name, font, html, want, diet, bad, blanks] of PAPERS.filter(([n]) => n.includes(process.env.UAT_ONLY ?? ''))) {
    await p.setContent(`<body style="margin:0;background:#6b5a48"><div style="background:#fbfaf4;margin:${bad.far ? '180px 160px' : '40px'};padding:40px;font:21px ${font};${bad.turn && Math.abs(bad.turn) < 10 ? `transform:rotate(${bad.turn}deg);` : ''}${bad.blur ? 'filter:blur(0.7px);' : ''}">${html}</div>${bad.shadow ? '<div style="position:fixed;inset:0;background:linear-gradient(115deg,transparent 35%,rgba(0,0,0,.45) 60%)"></div>' : ''}`);
    // Every line that asks for something, had it been read perfectly: each must be filled or shown.
    const ideal = readPaper(await p.evaluate(() => document.body.innerText), therapies, diets);
    const clean = (await p.screenshot({ type: 'jpeg', quality: 80 })).toString('base64');
    // The app's own code (src/lib/readPhoto.ts) reads it, in a browser, as on the phone.
    const r = await web.evaluate(async ({ clean, noise, side, id, code, save, grains }) => {
      window.lib ??= await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      let photo = new Blob([Uint8Array.from(atob(clean), (c) => c.charCodeAt(0))], { type: 'image/jpeg' });
      if (side) photo = await window.lib.turned(await createImageBitmap(photo), side, 4000);
      if (noise) {
        const bmp = await createImageBitmap(photo), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
        const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); const d = g.getImageData(0, 0, c.width, c.height);
        let seed = grains; for (let i = 0; i < d.data.length; i += 4) { seed = (seed * 16807) % 2147483647; const n = (seed / 2147483647 - 0.5) * 70; for (const j of [0, 1, 2]) d.data[i + j] += n; }
        g.putImageData(d, 0, 0); photo = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
      }
      window.sent.length = 0; const t0 = performance.now();
      const read = (await window.lib.readPrescription(id, photo)) ?? { lines: [], unread: [], diet_template_id: null };
      const b64 = async (blob) => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
      const turns = []; let from = t0;
      for (const x of window.sent) { turns.push({ phone: x.from - from, server: x.to - x.from, status: x.status, jpeg: save && await b64(x.body) }); from = x.to; }
      return { ...read, ms: from - t0, turns };
    }, { save: !!SAVE, grains: +(process.env.UAT_SEED ?? bad.seed ?? 7), clean, noise: bad.noise, side: Math.abs(bad.turn ?? 0) > 10 ? bad.turn : 0, id: made.id, code });
    const got = Object.fromEntries(r.lines.map((l) => [therapies.find((t) => t.id === l.therapy_id).name, l.sessions]));
    const gotDiet = diets.find((d) => d.id === r.diet_template_id)?.name ?? null;
    const right = Object.entries(want).filter(([t, n]) => got[t] === n).length + (diet && gotDiet === diet ? 1 : 0);
    const wrong = Object.entries(got).filter(([t, n]) => want[t] !== n).length + (gotDiet && gotDiet !== diet ? 1 : 0);
    const all = Object.keys(want).length + (diet ? 1 : 0);
    const shown = [...r.lines.map((l) => l.text), ...r.unread];
    const lost = [...new Set([...ideal.lines.map((l) => l.text), ...ideal.unread])].filter((t) => !shown.some((s) => alike(s, t)) && !ideal.lines.filter((l) => l.text === t).some((l) => r.lines.some((x) => x.therapy_id === l.therapy_id)));
    sum.lost += lost.length; if (SAVE) r.turns.forEach((t, i) => writeFileSync(`${SAVE}/${name.replace(/\W+/g, '-')}.${i}.jpg`, Buffer.from(t.jpeg, 'base64')));
    sum.right += right; sum.wrong += wrong; sum.blank += all - right; traps += blanks ?? 0;
    console.log(`${name}: ${right} of ${all} right, ${all - right} blank, ${wrong} wrong · ${(r.ms / 1000).toFixed(1)} s (${r.turns.map((t) => `${(t.phone / 1000).toFixed(1)}+${(t.server / 1000).toFixed(1)}${t.status === 200 ? '' : ` ${t.status}`}`).join(', ')})${lost.length ? ` · LOST: ${lost.join(' | ')}` : ''}${r.not_theirs ? ` · names ${r.not_theirs}` : ''}${r.unread.length ? ` · left for a person: ${r.unread.join(' | ')}` : ''}${wrong || right < all ? ` · got ${JSON.stringify(got)}` : ''}`);
  }
  console.log('TOTAL', JSON.stringify(sum), '| lines that must stay blank:', traps);
} finally { await b.close(); await api('POST', `/patients/${made.id}/remove`, {}, token); }
if (sum.wrong) process.exit(1);
