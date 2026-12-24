// node scripts/uat-1428-read.mjs — made-up printed prescriptions in different layouts, photographed badly, and how many of their lines
// the reader gets right, leaves blank or gets wrong (#1428). A wrong line is worse than a blank one. E2E_BASE_URL picks the stack.
import { chromium } from '@playwright/test';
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
];
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const sum = { right: 0, blank: 0, wrong: 0 }; let traps = 0;
try {
  const p = await b.newPage({ viewport: { width: 820, height: 1160 }, deviceScaleFactor: 2.5 });
  const web = await b.newPage(); await web.goto(APP);
  for (const [name, font, html, want, diet, bad, blanks] of PAPERS) {
    await p.setContent(`<body style="margin:0;background:#6b5a48"><div style="background:#fbfaf4;margin:${bad.far ? '180px 160px' : '40px'};padding:40px;font:21px ${font};${bad.turn && Math.abs(bad.turn) < 10 ? `transform:rotate(${bad.turn}deg);` : ''}${bad.blur ? 'filter:blur(0.7px);' : ''}">${html}</div>${bad.shadow ? '<div style="position:fixed;inset:0;background:linear-gradient(115deg,transparent 35%,rgba(0,0,0,.45) 60%)"></div>' : ''}`);
    const clean = (await p.screenshot({ type: 'jpeg', quality: 80 })).toString('base64');
    // As the phone does it (src/lib/readPhoto.ts): turned and shrunk on a canvas, asked again at another angle.
    const t0 = Date.now();
    const r = await web.evaluate(async ({ clean, noise, side, url, token }) => {
      const bin = Uint8Array.from(atob(clean), (c) => c.charCodeAt(0));
      let bmp = await createImageBitmap(new Blob([bin], { type: 'image/jpeg' }));
      const draw = (img, angle, longest, grain) => {
        const k = Math.min(1, longest / Math.max(img.width, img.height)), w = img.width * k, h = img.height * k, a = (angle * Math.PI) / 180, s = Math.abs(Math.sin(a)), o = Math.abs(Math.cos(a));
        const c = document.createElement('canvas'); c.width = Math.round(w * o + h * s); c.height = Math.round(w * s + h * o);
        const g = c.getContext('2d'); g.translate(c.width / 2, c.height / 2); g.rotate(a); g.drawImage(img, -w / 2, -h / 2, w, h);
        if (grain) { g.resetTransform(); const d = g.getImageData(0, 0, c.width, c.height); let seed = 7; for (let i = 0; i < d.data.length; i += 4) { seed = (seed * 16807) % 2147483647; const n = (seed / 2147483647 - 0.5) * 70; for (const j of [0, 1, 2]) d.data[i + j] += n; } g.putImageData(d, 0, 0); }
        return c;
      };
      if (noise || side) bmp = await createImageBitmap(draw(bmp, side || 0, 4000, noise));
      let best = null; let asks = 0;
      for (const turn of [0, 2, -2, 90, 270, 180]) {
        const body = await new Promise((ok) => draw(bmp, turn, 2200).toBlob(ok, 'image/jpeg', 0.85));
        const got = await (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${token}` }, body })).json(); asks++;
        if (got.lines.length + got.unread.length && (!best || got.lines.length > best.lines.length)) best = got;
        if (best && (!best.unread.length || turn === -2 || Math.abs(turn) > 5)) break;
      }
      return { ...(best ?? { lines: [], unread: [], diet_template_id: null }), asks };
    }, { clean, noise: bad.noise, side: Math.abs(bad.turn ?? 0) > 10 ? bad.turn : 0, url: `${APP}/api/patients/${made.id}/prescriptions/read`, token });
    const got = Object.fromEntries(r.lines.map((l) => [therapies.find((t) => t.id === l.therapy_id).name, l.sessions]));
    const gotDiet = diets.find((d) => d.id === r.diet_template_id)?.name ?? null;
    const right = Object.entries(want).filter(([t, n]) => got[t] === n).length + (diet && gotDiet === diet ? 1 : 0);
    const wrong = Object.entries(got).filter(([t, n]) => want[t] !== n).length + (gotDiet && gotDiet !== diet ? 1 : 0);
    const all = Object.keys(want).length + (diet ? 1 : 0);
    sum.right += right; sum.wrong += wrong; sum.blank += all - right; traps += blanks ?? 0;
    console.log(`${name}: ${right} of ${all} right, ${all - right} blank, ${wrong} wrong · ${r.asks} looks, ${((Date.now() - t0) / 1000).toFixed(1)} s${r.not_theirs ? ` · names ${r.not_theirs}` : ''}${r.unread.length ? ` · left for a person: ${r.unread.join(' | ')}` : ''}${wrong || right < all ? ` · got ${JSON.stringify(got)}` : ''}`);
  }
  console.log('TOTAL', JSON.stringify(sum), '| lines that must stay blank:', traps);
} finally { await b.close(); await api('POST', `/patients/${made.id}/remove`, {}, token); }
if (sum.wrong) process.exit(1);
