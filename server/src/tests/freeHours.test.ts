/**
 * A free hour of the day lists who could come then (story s11): in house, nothing that day, and a therapist
 * and a room free. Its own guests on one day in 2030; everyone else's therapist is away, so only ours is free.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { bookingWho, freeHours } from '../cardChoices.js';
import { requireDemoData } from './demoGuard.js';
import { centreTime } from './centreTime.js';

const allDay = Object.fromEntries(
  ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { start: '10:00', end: '12:00' }]),
);

async function main() {
  const prisma = new PrismaClient();
  const undo: (() => Promise<unknown>)[] = [];
  try {
    await prisma.$connect();
    await requireDemoData(prisma);
    const iso = '2030-05-14';
    const [before, day, after] = ['2030-05-10', iso, '2030-05-20'].map((d) => new Date(`${d}T00:00:00.000Z`));
    const eve = await centreTime('2030-05-13', '11:30', prisma);
    for (const s of await prisma.staff.findMany({ where: { is_active: true } })) {
      const off = await prisma.timeOff.create({ data: { entity_type: 'staff', entity_id: s.id, date: day, start_date: day, end_date: day, description: 'Free hours test' } });
      undo.unshift(() => prisma.timeOff.delete({ where: { id: off.id } }));
    }
    const therapy = await prisma.therapy.create({ data: { name: 'Free Therapy', required_amenities: [], duration_minutes: 60, requires_gender_match: false } });
    undo.unshift(() => prisma.therapy.delete({ where: { id: therapy.id } }));
    const room = await prisma.therapyRoom.create({ data: { name: 'Free Room', amenities: [], is_active: true, weekly_schedule: allDay } });
    undo.unshift(() => prisma.therapyRoom.delete({ where: { id: room.id } }));
    const staff = await prisma.staff.create({ data: { name: 'Free Hands', gender: 'other', is_active: true, specializations: [therapy.id], weekly_schedule: allDay } });
    undo.unshift(() => prisma.staff.delete({ where: { id: staff.id } }));
    const guest = async (name: string, stay: { end_date?: Date; companion?: boolean } = {}, more = {}) => {
      const p = await prisma.patient.create({ data: { name: `Free ${name}`, gender: 'other', ...more } });
      undo.unshift(() => prisma.patient.delete({ where: { id: p.id } }));
      const s = await prisma.patientStay.create({ data: { patient_id: p.id, start_date: before, end_date: after, duration_days: 11, ...stay } });
      undo.unshift(() => prisma.patientStay.delete({ where: { id: s.id } }));
      return p.id;
    };
    const idle = await guest('Idle');
    const booked = await guest('Booked');
    await guest('Leaving', { end_date: day });
    await guest('Companion', { companion: true });
    await guest('Resting', {}, { treatment_limits: { rest_days: [{ date: iso }] } });
    const away = await guest('Away');
    const out = await prisma.timeOff.create({ data: { entity_type: 'patient', entity_id: away, date: day, start_date: day, end_date: day, description: 'Trip' } });
    undo.unshift(() => prisma.timeOff.delete({ where: { id: out.id } }));
    const appt = await prisma.appointment.create({ data: { patient_id: booked, therapy_id: therapy.id, staff_id: staff.id, room_id: room.id, scheduled_date: day, start_time: '10:00', duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'pending', assignment_type: 'manual' } });
    undo.unshift(() => prisma.appointment.delete({ where: { id: appt.id } }));

    assert.deepEqual(await freeHours(iso, prisma, eve), [{ hour: '11:00', patients: [idle] }], 'only the hour the therapist is free, and only the guest expecting something');
    assert.deepEqual((await bookingWho(iso, prisma, '11:00')).none.map((g) => g.id), [idle], 'the booking sheet lists the same guest');
    assert.deepEqual((await bookingWho(iso, prisma)).none.map((g) => g.id), [idle], 'and so does the sheet opened from +');
    // Noon at the centre: the therapist has gone.
    assert.deepEqual(await freeHours(iso, prisma, await centreTime(iso, '12:00', prisma)), [], 'an hour gone by is not free');
    assert.deepEqual(await freeHours(iso, prisma, await centreTime('2030-05-15', '12:00', prisma)), [], 'nor a day gone by');
    const was = await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } });
    undo.unshift(() => prisma.settings.update({ where: { id: 'singleton' }, data: { own_treatments: was.own_treatments } }));
    await prisma.settings.update({ where: { id: 'singleton' }, data: { own_treatments: false } });
    assert.deepEqual(await freeHours(iso, prisma, eve), [], 'nobody is listed where guests have no treatments of their own');
    assert.deepEqual((await bookingWho(iso, prisma)).none, [], 'from + either');
    console.log('freeHours: ok');
  } finally {
    for (const u of undo) await u().catch((e) => console.error('tidy', e.message));
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
