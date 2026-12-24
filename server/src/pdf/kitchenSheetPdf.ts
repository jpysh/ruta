import PDFDocument from 'pdfkit';
import { PrismaClient } from '@prisma/client';
import { kitchenMeals, loadDietsForDay, mealLabel, mealsBefore } from '../dietResolution.js';
import { addHeader } from './dailySchedulePdf.js';
import { awayLabel } from '../availability.js';

/**
 * The kitchen's page for one day (#414): one A4, per meal how many of each plan
 * to cook, then who eats something of their own. The cook reads counts; the day
 * sheet's paragraphs per plan are for patients.
 */
export async function generateKitchenSheetPdf(dateISO: string, prisma: PrismaClient): Promise<Buffer> {
  const margin = 36;
  const doc = new PDFDocument({ size: 'A4', margins: { top: margin, bottom: margin, left: margin, right: margin } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: any) => chunks.push(Buffer.from(c)));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const day = new Date(dateISO);
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const centreName = settings?.centre_name || process.env.CENTRE_NAME || 'Wellness Centre';
  const [stays, diets, treated, events, timeOff] = await Promise.all([
    prisma.patientStay.findMany({ where: { start_date: { lte: day }, end_date: { gte: day }, on_site: true }, include: { Patient: true } }),
    loadDietsForDay(day, prisma),
    prisma.appointment.findMany({ where: { scheduled_date: day, status: { notIn: ['cancelled', 'no_show'] } }, select: { patient_id: true } }),
    prisma.programEvent.findMany({ where: { from_day: null, patients_scope: { notIn: ['custom', 'group'] } } }),
    prisma.timeOff.findMany({ where: { entity_type: 'patient' } }),
  ]);
  // Only the patients staying eat the centre's meals; an outpatient goes home.
  const withTreatment = new Set(treated.map((a) => a.patient_id));
  const startOf = (label: string) => events.find((x) => x.activity_name.toLowerCase() === label.toLowerCase())?.start_time;
  const arriving = new Map(stays.filter((s) => s.start_date.getTime() === day.getTime() && s.arriving_time).map((s) => [s.patient_id, s.arriving_time]));
  const people = [...new Map(stays.map((s) => [s.patient_id, s.Patient])).values()]
    .map((p) => ({ name: p.name, diet: diets.dietFor(p, withTreatment.has(p.id)), away: awayLabel(timeOff, p.id, day), arrives: arriving.get(p.id) ?? null, skip: mealsBefore(arriving.get(p.id), (m) => startOf(mealLabel[m])) }));
  const late = people.filter((p) => p.skip.length).sort((a, b) => a.name.localeCompare(b.name));
  // A guest out for the day still eats: the cook keeps their plate aside rather than not cooking it (#695).
  const away = people.filter((p) => p.away).sort((a, b) => a.name.localeCompare(b.name));
  const meals = kitchenMeals(people);
  // A meal prints with the window it is served in, when the centre has one by that name.
  const windowOf = (label: string) => {
    const e = events.find((x) => x.activity_name.toLowerCase() === label.toLowerCase());
    return e ? ` ${e.start_time}–${e.end_time}` : '';
  };

  addHeader(doc, dateISO, centreName);
  const x = doc.page.margins.left;
  const w = doc.page.width - x - doc.page.margins.right;
  doc.font('Helvetica-Bold').fontSize(12).text(`Kitchen — ${people.length} staying`, x, doc.y, { width: w, align: 'center' });
  doc.moveDown(0.6);
  if (!people.length) doc.font('Helvetica').fontSize(11).text('Nobody is staying this day.', x);

  const COUNT_W = 34;
  if (away.length) {
    doc.font('Helvetica-Bold').fontSize(11).text('Away — keep their meals aside', x, doc.y, { width: w });
    for (const p of away) doc.font('Helvetica-Bold').fontSize(10).text(p.name, x + COUNT_W, doc.y, { width: w - COUNT_W, continued: true }).font('Helvetica').text(`  ${p.away}`);
    doc.moveDown(0.6);
  }
  if (late.length) {
    doc.font('Helvetica-Bold').fontSize(11).text('Arriving late — not counted for', x, doc.y, { width: w });
    for (const p of late) doc.font('Helvetica-Bold').fontSize(10).text(p.name, x + COUNT_W, doc.y, { width: w - COUNT_W, continued: true }).font('Helvetica').text(`  arrives ${p.arrives}: ${p.skip.map((m) => mealLabel[m].toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1')}`);
    doc.moveDown(0.6);
  }
  // Named, before the counts (#977): a limit inside a plan's count is a plate the cook gets wrong.
  const limited = people.filter((p) => p.diet.foodLimits).sort((a, b) => a.name.localeCompare(b.name));
  if (limited.length) {
    doc.font('Helvetica-Bold').fontSize(11).text('Food limits', x, doc.y, { width: w });
    for (const p of limited) doc.font('Helvetica-Bold').fontSize(10).text(p.name, x + COUNT_W, doc.y, { width: w - COUNT_W, continued: true }).font('Helvetica').text(`  ${p.diet.foodLimits}`);
    doc.moveDown(0.6);
  }
  for (const m of people.length ? meals : []) {
    if (!m.counts.length && !m.exceptions.length) continue;
    doc.font('Helvetica-Bold').fontSize(12).text(`${mealLabel[m.meal]}${windowOf(mealLabel[m.meal])} — ${m.total}`, x, doc.y + 4, { width: w });
    doc.moveTo(x, doc.y + 1).lineTo(x + w, doc.y + 1).stroke();
    doc.moveDown(0.3);
    for (const c of m.counts) {
      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(11).text(String(c.n), x, y, { width: COUNT_W - 6, align: 'right' });
      doc.text(c.plan, x + COUNT_W, y, { width: w - COUNT_W, continued: true })
        .font('Helvetica').text(`  ${c.food || "the centre's usual food"}`);
      doc.moveDown(0.15);
    }
    if (m.exceptions.length) {
      doc.font('Helvetica-Bold').fontSize(10).text('Their own:', x + COUNT_W, doc.y + 2, { width: w - COUNT_W });
      for (const e of m.exceptions) {
        doc.font('Helvetica-Bold').fontSize(10).text(e.name, x + COUNT_W, doc.y, { width: w - COUNT_W, continued: true })
          .font('Helvetica').text(`  ${e.food || 'nothing'} (${e.plan})`);
      }
    }
    doc.moveDown(0.6);
  }

  doc.end();
  return await done;
}
