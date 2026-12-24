/**
 * Classes by day of stay: a day counts from each guest's arrival, or from the group's, and the class then
 * reaches the guard, the guest's and the leader's links as any dated class does. The first half is pure;
 * the second has its own days in 2030, tidied afterwards. Needs a running server: API_BASE.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PrismaClient, type ProgramEvent } from '@prisma/client';
import { activeEventsOnDay, coversRequiredEvent } from '../availability.js';
import { loadProgramme, programme } from '../programme.js';
import { generateProgrammeSheetPdf } from '../pdf/programmeSheetPdf.js';
import { requireDemoData } from './demoGuard.js';

const day = (d: string) => new Date(`2030-05-${d}T00:00:00.000Z`);
const cls = (activity_name: string, from_day: number | null, to_day = from_day, over: Partial<ProgramEvent> = {}) => ({
  id: activity_name, activity_name, from_day, to_day, start_time: '17:00', end_time: '18:00', date: null, start_date: null, end_date: null,
  recurrence: null, weekdays: [], patients_scope: 'all', patient_ids: [], group_name: null, staff_id: null, staff_ids: [], staff_scope: 'none', is_optional: false, ...over,
}) as unknown as ProgramEvent;
const stay = (patient_id: string, a: string, b: string, group_name: string | null = null) => ({ patient_id, start_date: day(a), end_date: day(b), group_name });
/** Name: guests, for each class that day. */
const on = (rows: ProgramEvent[], stays: ReturnType<typeof stay>[], holds: Parameters<typeof programme>[2], d: string) =>
  programme(rows, stays, holds, day(d), day(d)).events.map((e) => `${e.activity_name}: ${e.patient_ids.join(' ')}`);

const talk = cls('Talk', 1), silence = cls('Silence', 2, -2), circle = cls('Circle', -1);
const rows = [talk, silence, circle];

// Arriving any day, for any length: Asha is on her last day as Bina arrives.
{
  const s = [stay('asha', '01', '07'), stay('bina', '07', '09')];
  assert.deepEqual(on(rows, s, [], '01'), ['Talk: asha']);
  assert.deepEqual(on(rows, s, [], '06'), ['Silence: asha']);
  assert.deepEqual(on(rows, s, [], '07'), ['Talk: bina', 'Circle: asha']);
  assert.deepEqual(on(rows, s, [], '08'), ['Silence: bina']);
  assert.deepEqual(on(rows, s, [], '10'), []);
  assert.deepEqual(on(rows, [stay('visitor', '01', '01')], [], '01'), [], 'a visit within one day is not a stay');
}
// A group counts from the day most of it came: one early and one late guest are on the group's day.
{
  const s = [stay('a', '02', '08', 'G'), stay('b', '02', '08', 'G'), stay('early', '01', '08', 'G'), stay('late', '04', '08', 'G')];
  assert.deepEqual(on(rows, s, [], '01'), [], 'the early one waits for the group');
  assert.deepEqual(on(rows, s, [], '02'), ['Talk: a b early']);
  assert.deepEqual(on(rows, s, [], '04'), ['Silence: a b early late']);
  assert.deepEqual(programme(rows, s, [], day('04'), day('04')).dayOf('late', day('04')), { n: 3, of: 7 });
  const hold = { group_name: 'G', start_date: day('01'), end_date: day('08'), keep_until: null };
  assert.deepEqual(on(rows, s, [hold], '01'), ['Talk: early'], 'held dates come first');
  // Rooms held with no name yet: the class runs, so its leader and room are taken. A tentative hold takes neither.
  assert.deepEqual(on([talk], [], [hold], '01'), ['Talk: ']);
  assert.deepEqual(on([talk], [], [{ ...hold, keep_until: day('01') }], '01'), []);
}
// A centre without one gets its own rows back untouched.
{
  const daily = [cls('Yoga', null)];
  assert.equal(programme(daily, [stay('a', '01', '07')], [], day('01')).events, daily);
}
// It never takes the daily class from the others, and only its own guests are expected at it.
{
  const yoga = cls('Yoga', null, null, { recurrence: 'weekly', weekdays: ['wednesday'] });
  const { events } = programme([yoga, talk], [stay('a', '01', '07')], [], day('01'), day('01'));
  assert.deepEqual(activeEventsOnDay(events, day('01')).map((e) => e.activity_name), ['Yoga', 'Talk']);
  const only = events.filter((e) => e.from_day);
  assert.ok(coversRequiredEvent(only, day('01'), 1000, 1100, null, 'a'));
  assert.ok(!coversRequiredEvent(only, day('01'), 1000, 1100, null, 'b'));
}

const API_BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;
const TAG = 'Programmetest';
const prisma = new PrismaClient();
const tidy = async () => {
  const ids = (await prisma.patient.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  await prisma.appointment.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.dietPlanSegment.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.patientStay.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.patient.deleteMany({ where: { id: { in: ids } } });
  await prisma.programEvent.deleteMany({ where: { activity_name: { startsWith: TAG } } });
};
try {
  await requireDemoData(prisma);
  await tidy();
  const { token } = await (await fetch(`${API_BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
  const raw = (method: string, path: string, body?: unknown) => fetch(`${API_BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const therapy = await prisma.therapy.findFirstOrThrow({ where: { is_consultation: false } });
  const staff = await prisma.staff.findFirstOrThrow({ where: { is_active: true, role: { not: 'doctor' } } });
  const guest = await (await raw('POST', '/patients', { name: `${TAG} Asha`, gender: 'female', stay: { start_date: '2030-05-01', end_date: '2030-05-07' } })).json();
  const appt = await prisma.appointment.create({ data: { patient_id: guest.id, therapy_id: therapy.id, staff_id: staff.id, scheduled_date: day('07'), start_time: '05:00', duration_minutes: 60, co_staff_ids: [], session_number: 1, total_sessions: 1, status: 'pending', assignment_type: 'manual' } });
  // Before opening, so none of the example's own guests is being treated then.
  const body = { activity_name: `${TAG} circle`, start_time: '05:00', end_time: '06:00', from_day: -1, to_day: -1, staff_scope: 'custom', staff_id: staff.id, staff_ids: [staff.id] };
  assert.equal((await raw('POST', '/program-events', body)).status, 409, 'its leader is treating someone on that last day');
  assert.ok((await raw('POST', '/program-events', { ...body, from_day: 3, to_day: 2 })).status >= 400, 'days out of order');
  await prisma.appointment.delete({ where: { id: appt.id } });
  assert.equal((await raw('POST', '/program-events', body)).status, 201);
  const late = await loadProgramme(prisma, day('07'), day('07'));
  assert.deepEqual(late.events.find((e) => e.activity_name === `${TAG} circle`)?.patient_ids, [guest.id]);
  // A centre whose guests have no treatments of their own prints the day by time, then who is in house.
  const sheet = execFileSync('pdftotext', ['-raw', '-', '-'], { input: await generateProgrammeSheetPdf('2030-05-07', prisma, TAG) }).toString().replace(/\s+/g, ' ');
  assert.ok(sheet.includes(`05:00–06:00 ${TAG} circle ${staff.name}`), `the sheet lacks the class or its leader: ${sheet.slice(0, 600)}`);
  assert.ok(sheet.includes('Leaves · Day 7 of 7') && !sheet.includes('NO THERAPIST'), 'the sheet lacks who leaves today');
  // A longer stay moves the last day with it: nothing to repair.
  await prisma.patientStay.updateMany({ where: { patient_id: guest.id }, data: { end_date: day('08') } });
  assert.ok(!(await loadProgramme(prisma, day('07'), day('07'))).events.some((e) => e.activity_name === `${TAG} circle` && e.patient_ids.includes(guest.id)));
} finally {
  await tidy();
  await prisma.$disconnect();
}
console.log('programme: ok');
