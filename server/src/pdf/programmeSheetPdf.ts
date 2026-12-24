/**
 * The day sheet of a centre whose guests share a programme and have no treatments of their own (Settings
 * says so): the day as one list by time, with who leads it, where and for whom, then everyone in house.
 * The usual sheet, a row per guest and a column per hour, was a grid of empty boxes there.
 */
import type { PrismaClient } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { eventAppliesToStaff, eventHitsDay, offOnDay, overlaps, teamOf, toMinutes } from '../availability.js';
import { loadDietsForDay, mealLabel, mealOrder } from '../dietResolution.js';
import { roomOn } from '../guestRooms.js';
import { loadProgramme } from '../programme.js';
import { inWords } from '../words.js';
import { addHeader, notFixedLine } from './dailySchedulePdf.js';

const MARGIN = 36, FOOT = 14;

export async function generateProgrammeSheetPdf(dateISO: string, prisma: PrismaClient, centreName: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN }, bufferPages: true });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const day = new Date(dateISO);
  const [{ events, dayOf }, stays, appts, staff, rooms, therapies, diets, timeOff] = await Promise.all([
    loadProgramme(prisma, day, day),
    prisma.patientStay.findMany({ where: { start_date: { lte: day }, end_date: { gte: day } }, include: { Patient: true, GuestRoom: { select: { name: true } }, EarlierRooms: { include: { GuestRoom: { select: { name: true } } } } } }),
    prisma.appointment.findMany({ where: { scheduled_date: day, status: { not: 'cancelled' } }, include: { Patient: { select: { name: true } } } }),
    prisma.staff.findMany(), prisma.therapyRoom.findMany(), prisma.therapy.findMany(),
    loadDietsForDay(day, prisma),
    prisma.timeOff.findMany({ where: { entity_type: { in: ['staff', 'room'] } } }),
  ]);
  const guests = [...new Map(stays.map((s) => [s.patient_id, s])).values()].sort((a, b) => a.Patient.name.localeCompare(b.Patient.name));
  const nameOf = new Map(guests.map((s) => [s.patient_id, s.Patient.name]));
  const out = (type: 'staff' | 'room', id: string, from: string, to: string) => offOnDay(timeOff, type, id, day).some((b) => overlaps(b.s, b.e, toMinutes(from), toMinutes(to)));
  const person = (id: string, from: string, to: string) => `${staff.find((s) => s.id === id)?.name ?? ''}${out('staff', id, from, to) ? ' (off)' : ''}`;
  const room = (id: string | null, from: string, to: string) => (id ? `${rooms.find((r) => r.id === id)?.name ?? ''}${out('room', id, from, to) ? ' (out)' : ''}` : '');

  const running = events.filter((e) => e.patients_scope !== 'none' && eventHitsDay(e, day));
  const isMeal = (name: string) => mealOrder.some((m) => mealLabel[m].toLowerCase() === name.trim().toLowerCase());
  const whom = (e: (typeof events)[number]) => {
    const ids = e.patients_scope === 'custom' ? e.patient_ids : e.patients_scope === 'group' ? guests.filter((s) => s.group_name === e.group_name).map((s) => s.patient_id) : null;
    const names = (list: string[]) => list.map((id) => nameOf.get(id)).filter(Boolean).join(', ');
    if (ids) {
      if (guests.length && guests.every((s) => ids.includes(s.patient_id))) return 'Everyone';
      // Its own timetable reaches here as named guests: the group's name says it shorter.
      if (e.group_name) return e.group_name;
      return names(ids);
    }
    // Some are at their own class by day of stay then: the daily one is for the rest.
    const elsewhere = isMeal(e.activity_name) ? [] : running.filter((o) => o.from_day && !o.is_optional && overlaps(toMinutes(e.start_time), toMinutes(e.end_time), toMinutes(o.start_time), toMinutes(o.end_time)));
    return elsewhere.length ? `Everyone not at ${elsewhere.map((o) => o.activity_name).join(' or ')}` : 'Everyone';
  };
  const end = (start: string, minutes: number) => { const m = toMinutes(start) + minutes; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const plan = [
    ...running.map((e) => ({
      from: e.start_time, cells: [`${e.start_time}\u2013${e.end_time}`, e.activity_name,
        e.staff_scope === 'all' ? 'All the team' : staff.filter((s) => eventAppliesToStaff(e, s.id)).map((s) => person(s.id, e.start_time, e.end_time)).join(', '),
        room(e.room_id, e.start_time, e.end_time), `${whom(e)}${e.is_optional ? ' (optional)' : ''}`],
    })),
    // The odd massage or private class a guest has booked.
    ...appts.map((a) => {
      const to = end(a.start_time, a.duration_minutes);
      return { from: a.start_time, cells: [`${a.start_time}\u2013${to}`, therapies.find((t) => t.id === a.therapy_id)?.name ?? '', teamOf(a).map((id) => person(id, a.start_time, to)).join(' & ') || inWords('NO THERAPIST'), room(a.room_id, a.start_time, to), `${a.Patient.name}${a.status === 'no_show' ? " (DIDN'T COME)" : ''}`] };
    }),
  ].sort((a, b) => a.from.localeCompare(b.from) || a.cells[1].localeCompare(b.cells[1])).map((r) => r.cells);

  const house = guests.map((s) => {
    const d = dayOf(s.patient_id, day), diet = diets.dietFor(s.Patient, appts.some((a) => a.patient_id === s.patient_id));
    const slept = s.on_site ? roomOn(s, day.getTime()) : null;
    const bed = slept === s.guest_room_id ? s.GuestRoom?.name : s.EarlierRooms.find((r) => r.guest_room_id === slept)?.GuestRoom.name;
    const last = +s.end_date === +day, first = +s.start_date === +day;
    return [s.Patient.name, s.on_site ? bed ?? '' : 'Not staying', [first ? 'Arrives' : last ? 'Leaves' : '', d ? `Day ${d.n} of ${d.of}` : '', s.group_name ?? ''].filter(Boolean).join(' \u00b7 '),
      [diet.planName, diet.foodLimits && `Food limits: ${diet.foodLimits}`, diet.medication].filter(Boolean).join(' \u00b7 ')];
  });

  const x = MARGIN, w = doc.page.width - 2 * MARGIN, bottom = doc.page.height - MARGIN - FOOT;
  type Table = { heads: string[]; share: number[]; rows: string[][] };
  const tables: Table[] = [
    { heads: ['Time', 'What', 'Led by', 'Where', 'For'], share: [0.15, 0.24, 0.18, 0.16, 0.27], rows: plan },
    { heads: [`${inWords('Patients')} in house: ${guests.length}`, 'Room', 'Stay', 'Food'], share: [0.3, 0.15, 0.27, 0.28], rows: house },
  ];
  // Bold: what is on, and who is here. Measured in the weight it prints in.
  const font = (c: number, k: number, size: number, head = false) => doc.font(head || c === (k === 0 ? 1 : 0) ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
  const heightOf = (cells: string[], t: Table, k: number, size: number, head = false) =>
    Math.max(...cells.map((text, c) => font(c, k, size, head).heightOfString(text || ' ', { width: t.share[c] * w - 8 }))) + 8;

  addHeader(doc, dateISO, centreName, '', await notFixedLine(dateISO, prisma));
  const top = doc.y + 2;
  const total = (size: number) => tables.reduce((sum, t, k) => sum + heightOf(t.heads, t, k, size, true) + t.rows.reduce((n, r) => n + heightOf(r, t, k, size), 0) + 14, 0);
  // The biggest type that keeps the day on one page; a long day goes on to a second at the smallest.
  const size = [12, 11, 10].find((n) => total(n) <= bottom - top) ?? 9;

  let y = top;
  const row = (cells: string[], t: Table, k: number, head = false) => {
    const h = heightOf(cells, t, k, size, head);
    let cx = x;
    cells.forEach((text, c) => {
      const cw = t.share[c] * w;
      if (head) doc.save().rect(cx, y, cw, h).fillOpacity(0.07).fill('#000').restore();
      doc.rect(cx, y, cw, h).stroke();
      font(c, k, size, head).text(text, cx + 4, y + 4, { width: cw - 8, height: h - 4 });
      cx += cw;
    });
    y += h;
  };
  tables.forEach((t, k) => {
    if (!t.rows.length) { if (k === 0) { doc.font('Helvetica').fontSize(size).text('No classes on this day.', x, y + 4); y += 28; } return; }
    const headH = heightOf(t.heads, t, k, size, true);
    // A page is broken before a row that would not fit, never after (PDFKit moves the words and leaves the box).
    if (y + headH + heightOf(t.rows[0], t, k, size) > bottom) { doc.addPage(); addHeader(doc, dateISO, centreName); y = doc.y + 2; }
    row(t.heads, t, k, true);
    for (const r of t.rows) {
      if (y + heightOf(r, t, k, size) > bottom) { doc.addPage(); addHeader(doc, dateISO, centreName); y = doc.y + 2; row(t.heads, t, k, true); }
      row(r, t, k);
    }
    y += 14;
  });
  const pages = doc.bufferedPageRange().count;
  for (let n = 0; n < pages; n++) {
    doc.switchToPage(n);
    doc.font('Helvetica').fontSize(8).text(`Page ${n + 1} of ${pages}`, x, bottom + 4, { width: w, align: 'center', lineBreak: false });
  }
  doc.end();
  return done;
}
