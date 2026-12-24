/**
 * After a fix (#1427): whose day changed, each with a private link, and who is
 * still without cover with the reason. Its own small centre on one day in 2030.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { replanStaffDay, undoReplan } from '../replan.js';
import { whoToTell } from '../links.js';
import { requireDemoData } from './demoGuard.js';

const allDay = Object.fromEntries(
  ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { start: '09:00', end: '18:00' }]),
);

async function main() {
  const prisma = new PrismaClient();
  const undo: (() => Promise<unknown>)[] = [];
  try {
    await prisma.$connect();
    await requireDemoData(prisma);
    const iso = '2030-04-09';
    const day = new Date(`${iso}T00:00:00.000Z`);
    const now = { date: '2030-04-08', time: '17:00' };
    const therapy = async (name: string) => { const t = await prisma.therapy.create({ data: { name, required_amenities: [], duration_minutes: 60, requires_gender_match: false } }); undo.unshift(() => prisma.therapy.delete({ where: { id: t.id } })); return t; };
    const [shared, alone] = [await therapy('Tell Shared'), await therapy('Tell Alone')];
    const room = await prisma.therapyRoom.create({ data: { name: 'Tell Room', amenities: [], is_active: true, weekly_schedule: allDay } });
    undo.unshift(() => prisma.therapyRoom.delete({ where: { id: room.id } }));
    const person = async (name: string, specializations: string[]) => { const s = await prisma.staff.create({ data: { name, gender: 'other', is_active: true, specializations, weekly_schedule: allDay } }); undo.unshift(() => prisma.staff.delete({ where: { id: s.id } })); return s; };
    const sick = await person('Tell Sick', [shared.id, alone.id]);
    const cover = await person('Tell Cover', [shared.id]);
    const book = async (name: string, therapy_id: string, start_time: string) => {
      const p = await prisma.patient.create({ data: { name, gender: 'other' } });
      undo.unshift(() => prisma.patient.delete({ where: { id: p.id } }));
      const a = await prisma.appointment.create({ data: { patient_id: p.id, therapy_id, staff_id: sick.id, room_id: room.id, scheduled_date: day, start_time, duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'pending', assignment_type: 'manual' } });
      undo.unshift(() => prisma.appointment.delete({ where: { id: a.id } }));
    };
    await book('Tell Covered', shared.id, '10:00');
    await book('Tell Stranded', alone.id, '12:00');
    const off = await prisma.timeOff.create({ data: { entity_type: 'staff', entity_id: sick.id, date: day, start_date: day, end_date: day, description: 'Sick' } });
    undo.unshift(() => prisma.timeOff.delete({ where: { id: off.id } }));

    const plan = await replanStaffDay(sick.id, day, prisma, { apply: true, timeOffId: off.id, now });
    assert.equal(plan.moved.length, 1, 'one treatment has someone to take it');
    const told = await whoToTell([plan.batch_id!], [], prisma);
    assert.deepEqual(told.people.map((p) => p.name), ['Tell Cover'], 'only the therapist who is in and whose day changed');
    assert.deepEqual(told.people[0].dates, [iso]);
    assert.ok(told.people[0].token.length >= 20, 'with a private link');
    assert.equal((await whoToTell([plan.batch_id!], [], prisma)).people[0].token, told.people[0].token, 'the same link the next time');
    const stranded = told.uncovered.filter((u) => u.who.startsWith('Tell'));
    assert.equal(stranded.length, 1, 'the one nobody can take is named');
    assert.match(stranded[0].who, /^Tell Stranded/);
    assert.match(stranded[0].why, /Nobody else can take it that day/, 'with the reason');

    await undoReplan(plan.batch_id!, prisma);
    assert.deepEqual((await whoToTell([plan.batch_id!], [], prisma)).people, [], 'a fix undone since has nobody to tell');
    await prisma.auditLog.deleteMany({ where: { id: plan.batch_id! } });
    console.log('whoToTell: ok');
  } finally {
    for (const u of undo) await u().catch((e) => console.error('tidy', e.message));
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
