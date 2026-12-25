import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@prisma/client';
import { dischargeOf, letterheadOf, type DischargeView, type Letterhead, type Med } from '../discharge.js';
import { inWords } from '../words.js';

/**
 * The discharge summary on A4, at most two pages: letterhead, the facts grid,
 * the doctor's sections, the stay day by day, medicines and both signatures.
 * Laid out after the report a real centre hands its residents (#194).
 */
const DEVANAGARI = fileURLToPath(new URL('../../assets/NotoSansDevanagari-Regular.ttf', import.meta.url));
const M = 36;
const W = 595.28 - 2 * M;
const BOTTOM = 841.89 - M - 18;
const LINE = '#999';

const nice = (ymd: string) => (ymd ? new Date(`${ymd.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
/** "21–23 Nov 2026": a run of days says its month and year once. "30 Dec–2 Jan 2027" too, or it runs into "Day". */
const span = (a: string, b: string) => {
  const [from, to] = [nice(a), nice(b)];
  if (a === b) return from;
  return `${a.slice(0, 7) === b.slice(0, 7) ? String(Number(a.slice(8))) : from.slice(0, -5)}–${to}`;
};
const image = (doc: any, uri: string | null | undefined, x: number, y: number, opts: object) => {
  if (!uri?.startsWith('data:image/png') && !uri?.startsWith('data:image/jp')) return false;
  try { doc.image(Buffer.from(uri.split(',')[1], 'base64'), x, y, opts); return true; } catch { return false; }
};

/** The footer's own line; a summary not yet saved has no number, and an empty one left a bare '· ·' (#542). */
// Helvetica has no Devanagari and the Devanagari font no Latin letters: a line takes the one its script needs.
const face = (t: string) => (/[\u0900-\u097F]/.test(t) ? 'Local' : 'Helvetica');

// The name prints whole in the grid; the footer keeps 31 letters so its line stays on the page (#1137).
export const pageLine = (name: string, no: string, page: number, pages: number) => [name.length > 31 ? `${name.slice(0, 30)}…` : name, no, `page ${page} of ${pages}`].filter(Boolean).join(' · ');

export async function generateDischargePdf(v: DischargeView, centre: { name: string; address: string | null; logo: string | null }, lh: Letterhead): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: M, bufferPages: true });
  doc.registerFont('Local', DEVANAGARI);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const d = v.draft;
  const room = (h: number) => { if (doc.y + h > BOTTOM) doc.addPage(); };

  // Letterhead
  image(doc, centre.logo, M, M, { fit: [58, 58] });
  image(doc, lh.seal_logo, M + W - 58, M, { fit: [58, 58] });
  const tw = W - 140;
  doc.font('Helvetica-Bold').fontSize(15).fillColor('#1d4d33').text(centre.name, M + 70, M, { width: tw, align: 'center' });
  if (lh.name_local) doc.font('Local').fontSize(12).text(lh.name_local, { width: tw, align: 'center' });
  doc.fontSize(7.5).fillColor('#333');
  for (const t of [lh.registration_line, lh.accreditation_line, centre.address, [lh.phones && `Phone: ${lh.phones}`, lh.email, lh.website].filter(Boolean).join('  ·  ')]) {
    if (t) doc.font(face(t)).text(t, { width: tw, align: 'center' });
  }
  doc.y = Math.max(doc.y, M + 60) + 6;
  doc.moveTo(M, doc.y).lineTo(M + W, doc.y).lineWidth(1).strokeColor('#1d4d33').stroke();
  doc.moveDown(0.5).font('Helvetica-Bold').fontSize(13).fillColor('#000').text(inWords('Discharge Summary'), M, doc.y, { width: W, align: 'center' });
  doc.moveDown(0.4);

  // The facts grid: three label/value pairs a row.
  const cell = W / 3;
  const grid = (rows: [string, string][][]) => {
    for (const row of rows) {
      const y = doc.y;
      // A long email or address shrinks to fit before it wraps, and the row grows to its tallest cell,
      // so nothing is cut: the guest takes this page home (#845, #1137).
      const room = cell - 69;
      const cells = row.map(([k, val]) => {
        doc.font('Helvetica-Bold').fontSize(8);
        const size = Math.max(6, Math.min(8, (8 * room) / (doc.widthOfString(val || '') || 1)));
        const two = doc.fontSize(size).widthOfString(val || '') > room;
        return { k, val: val || '', size, two, h: two ? doc.heightOfString(val || '', { width: room, lineGap: -1 }) : 10 };
      });
      const rowH = Math.max(15, ...cells.map((c) => c.h + 3));
      cells.forEach(({ k, val, size, two }, i) => {
        const x = M + i * cell;
        doc.rect(x, y, cell, rowH).lineWidth(0.5).strokeColor(LINE).stroke();
        doc.font('Helvetica').fontSize(7).fillColor('#555').text(k, x + 3, y + 4, { width: 62, height: 10, ellipsis: true, lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(size).fillColor('#000').text(val, x + 66, two ? y + 1.5 : y + 3.5 + (8 - size) / 2, two ? { width: room, lineGap: -1 } : { width: room, height: 10, ellipsis: true, lineBreak: false });
      });
      doc.x = M; doc.y = y + rowH;
    }
  };
  const when = (ymd: string, t: string) => `${nice(ymd)}${t ? `, ${t}` : ''}`;
  grid([
    [[inWords('Discharge no.'), d.no], ['Registration no.', d.registration_no], ['Duration', `${v.days} ${v.days === 1 ? 'day' : 'days'}`]],
    [['Name', v.name], ['Age / gender', `${v.age ?? '—'} / ${v.gender}`], ['Admitted', when(v.from, d.admitted_time)]],
    [['Mobile', v.phone || ''], ['Email', v.email || ''], [inWords('Discharged'), when(v.to, d.discharged_time)]],
    [['Address', d.address], ['Country', d.country], ['Passport no.', d.passport]],
    ...(d.payment_amount ? [[['Total payment', d.payment_amount], ['Mode', d.payment_mode], ['Date of payment', /^\d{4}-\d\d-\d\d$/.test(d.payment_date || '') ? nice(d.payment_date) : d.payment_date]] as [string, string][]] : []),
    [['Weight', d.weight], ['Blood pressure', d.bp], ['Bowel', d.bowel]],
    [['Appetite', d.appetite], ['Sleep', d.sleep], ['Menstrual cycle', d.menstrual]],
    [...(v.dosha ? [['Doshic dominance', d.dosha] as [string, string]] : []), [inWords('Type of discharge'), d.discharge_type], ['Doctor', v.doctor?.name || '']],
  ]);
  doc.moveDown(0.6);

  const section = (title: string, body: string, writeIn = false, /** What must stand on the same page under it. */ under = 0) => {
    if (!body && !writeIn) return;
    doc.font('Helvetica').fontSize(8.5);
    room(14 + (body ? doc.heightOfString(body, { width: W }) : 24) + under);
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#1d4d33').text(title.toUpperCase(), M, doc.y, { width: W });
    if (body) doc.font('Helvetica').fontSize(8.5).fillColor('#000').text(body, { width: W });
    else {
      // Left empty on purpose: two ruled lines to write on by hand, never a silent gap.
      for (let i = 0; i < 2; i++) { const y = doc.y + 12; doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.4).strokeColor(LINE).stroke(); doc.y = y; }
    }
    doc.moveDown(0.35);
  };
  section(inWords('Condition at discharge'), d.condition, true);
  section('Final diagnosis', d.diagnosis, true);
  section('Reason for admission', d.reason);

  // The stay day by day. A row never splits across a page.
  const cols = [84, 32, 12, W - 84 - 32 - 12 - 58, 58];
  const xs = cols.map((_, i) => M + cols.slice(0, i).reduce((a, b) => a + b, 0));
  const head = () => {
    const y = doc.y;
    doc.rect(M, y, W, 13).fill('#e8f0eb');
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#000');
    ['Date', 'Day', '', 'Treatments', 'BP'].forEach((t, i) => doc.text(t, xs[i] + 3, y + 3.5, { width: cols[i] - 6, lineBreak: false }));
    doc.y = y + 13;
  };
  room(40);
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#1d4d33').text('TREATMENT DAY BY DAY', M, doc.y);
  doc.moveDown(0.2);
  head();
  // Days with nothing on them that read the same are one row, or a three-week stay ran to a second page.
  const runs: (DischargeView['table'][number] & { text: string; last: DischargeView['table'][number] })[] = [];
  for (const r of v.table) {
    const names = r.items.map((i) => i.name).join(', ');
    const text = r.ahead ? (names ? `Planned: ${names}` : r.note || 'Nothing planned') : names || r.note || 'Rest';
    const run = runs[runs.length - 1];
    if (run?.plain && r.plain && run.text === text) run.last = r;
    else runs.push({ ...r, text, last: r });
  }
  for (const r of runs) {
    const { text } = r;
    doc.font('Helvetica').fontSize(7.5);
    const h = Math.max(10.5, doc.heightOfString(text, { width: cols[3] - 6 }) + 3);
    if (doc.y + h > BOTTOM) { doc.addPage(); head(); }
    const y = doc.y;
    doc.moveTo(M, y + h).lineTo(M + W, y + h).lineWidth(0.3).strokeColor(LINE).stroke();
    doc.fillColor('#000').text(span(r.date, r.last.date), xs[0] + 3, y + 2, { width: cols[0] - 6, lineBreak: false });
    doc.text(r.last.day === r.day ? String(r.day) : `${r.day}–${r.last.day}`, xs[1] + 3, y + 2, { width: cols[1] - 6, lineBreak: false });
    if (!r.ahead && r.items.some((i) => i.consultation)) {
      const cx = xs[2] + 6, cy = y + 5.5;
      doc.polygon([cx, cy - 3.5], [cx + 3.5, cy], [cx, cy + 3.5], [cx - 3.5, cy]).fill('#1d4d33').fillColor('#000');
    }
    doc.text(text, xs[3] + 3, y + 2, { width: cols[3] - 6 });
    doc.text(r.bp, xs[4] + 3, y + 2, { width: cols[4] - 6, lineBreak: false });
    doc.x = M; doc.y = y + h;
  }
  const ly = doc.y + 6;
  doc.polygon([M + 3, ly - 3], [M + 6, ly], [M + 3, ly + 3], [M, ly]).fill('#1d4d33');
  doc.font('Helvetica').fontSize(7).fillColor('#555').text("a day with a doctor's consultation", M + 10, ly - 3);
  doc.fillColor('#000');
  doc.moveDown(0.6);

  section('Investigations', d.investigations);
  const meds = (title: string, list: Med[], writeIn = false) => {
    const lines = list.map((m, i) => `${i + 1}. ${m.name}${m.dose ? `  ${m.dose}` : ''}${m.timing ? `, ${m.timing}` : ''}${m.from ? `, from ${nice(m.from)}` : ''}${m.days ? `, ${m.days} days` : ''}`);
    section(title, lines.join('\n'), writeIn);
  };
  meds('Medication during stay', d.meds_stay);
  meds(inWords(`Advised medicines at discharge${d.meds_home_for ? `, for ${d.meds_home_for}` : ''}`), d.meds_home, true);
  section('Special instructions', d.instructions);
  section('Follow-up', [d.follow_up_date ? `On ${nice(d.follow_up_date)}.` : '', d.follow_up].filter(Boolean).join(' '), true);
  // Both blank share a heading, or a two-week stay runs to a second page. The signatures never stand on a page alone.
  const signatures = 80;
  if (d.urgent_when || d.urgent_how) section('When to obtain urgent care', d.urgent_when, true);
  section(d.urgent_when || d.urgent_how ? 'How to obtain urgent care' : 'When and how to obtain urgent care', d.urgent_how, true, signatures + 6);

  // Signatures side by side.
  room(signatures);
  const y = doc.y + 10;
  const [date, time] = d.signed_at.split(' ');
  const signed = `Date: ${nice(date)}${time ? `   Time: ${time}` : ''}`;
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#000').text(inWords('Signature of the patient'), M, y + 36);
  doc.font('Helvetica').fontSize(8).text(signed, M, y + 48);
  const rx = M + W - 200;
  image(doc, v.doctor?.signature, rx, y, { fit: [140, 32] });
  doc.font('Helvetica-Bold').fontSize(9).text(v.doctor?.name || 'Doctor', rx, y + 36, { width: 200 });
  const creds = [v.doctor?.qualification, v.doctor?.reg_no && `Reg. no. ${v.doctor.reg_no}`].filter(Boolean).join(', ');
  doc.font('Helvetica').fontSize(8);
  if (creds) doc.text(creds, rx, doc.y, { width: 200 });
  doc.text(signed, rx, doc.y, { width: 200 });

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // or writing in the margin starts a new page
    // The footer line may be Hindi and the rest is not: each part in its own font, centred together (#1136).
    doc.fontSize(7).fillColor('#666');
    const parts = [lh.footer_line, pageLine(v.name, d.no, i + 1, range.count)].filter((t): t is string => !!t).map((t, j) => (j ? `    ${t}` : t));
    let x = M + (W - parts.reduce((w, t) => w + doc.font(face(t)).widthOfString(t), 0)) / 2;
    for (const t of parts) { doc.font(face(t)).text(t, x, 841.89 - M - 8, { lineBreak: false }); x += doc.widthOfString(t); }
  }
  doc.end();
  return done;
}

/** The PDF for one stay, with the centre's letterhead; null when there is no such stay. */
export async function renderDischarge(stayId: string, prisma: PrismaClient) {
  const v = await dischargeOf(stayId, prisma);
  if (!v) return null;
  const s = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const pdf = await generateDischargePdf(v, { name: s?.centre_name || 'Wellness Centre', address: s?.address ?? null, logo: s?.logo ?? null }, letterheadOf(s?.letterhead));
  return { pdf, filename: inWords(`${v.name} - discharge summary.pdf`) };
}
