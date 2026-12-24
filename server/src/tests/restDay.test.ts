/**
 * No treatments on a day (#1328): that day's treatments move or are cancelled,
 * none can be booked, the doctor still can, and deleting the row puts them back.
 * A lighter day keeps what the person chose and takes off the rest, one Undo.
 *
 * Its own days in 2030, tidied afterwards. Needs a running server: API_BASE.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { requireDemoData } from './demoGuard.js';

const API_BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;
const TAG = 'Restday';
const DAY = '2030-06-12';
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const allWeek = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { start: '09:00', end: '18:00' }]));

async function tidy(prisma: PrismaClient) {
  const patients = (await prisma.patient.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  await prisma.timeOff.deleteMany({ where: { entity_id: { in: patients } } });
  await prisma.appointment.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.patientStay.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.patient.deleteMany({ where: { id: { in: patients } } });
  await prisma.staff.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.therapyRoom.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.therapy.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function main() {
  const prisma = new PrismaClient();
  try {
    await requireDemoData(prisma);
    await tidy(prisma);
    const { token } = await (await fetch(`${API_BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
    const raw = (method: string, path: string, body?: unknown) => fetch(`${API_BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const call = async (method: string, path: string, body?: unknown) => { const res = await raw(method, path, body); assert.ok(res.ok, `${method} ${path}: ${res.status} ${await res.clone().text()}`); return res.status === 204 ? null : res.json(); };

    const therapy = await call('POST', '/therapies', { name: `${TAG} Abhyanga`, duration_minutes: 60 });
    const asha = await call('POST', '/staff', { name: `${TAG} Asha`, gender: 'female', specializations: [therapy.id], weekly_schedule: allWeek });
    const room = await call('POST', '/rooms', { name: `${TAG} Room`, weekly_schedule: allWeek });
    const p = await call('POST', '/patients', { name: `${TAG} Meera`, gender: 'female', stay: { start_date: '2030-06-10', end_date: '2030-06-20' } });
    const a = await prisma.appointment.create({ data: { patient_id: p.id, therapy_id: therapy.id, staff_id: asha.id, room_id: room.id, co_staff_ids: [], scheduled_date: at(DAY), start_time: '10:00', duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
    const now = () => prisma.appointment.findUniqueOrThrow({ where: { id: a.id } });
    const rest = (cancel: boolean) => call('POST', '/timeoff', { entity_type: 'patient', entity_id: p.id, date: DAY, start_date: DAY, end_date: DAY, description: 'No treatments', cancel, move: !cancel });

    const log = async () => (await new Promise((r) => setTimeout(r, 200)), await call('GET', '/log')).entries as { text: string; undo: string | null; how?: string }[];
    const moved = await rest(false);
    const [line, under] = await log();
    assert.match(line.text, new RegExp(`^No treatments for ${p.name} on `));
    assert.deepEqual([line.undo, line.how], [moved.id, 'rest'], 'the Log can undo it');
    assert.ok(!under.text.includes('day\'s check'), 'its moves are not a second line');
    assert.deepEqual(moved.rested, { moved: 1, cancelled: 0 });
    assert.ok((await now()).scheduled_date > at(DAY), 'moved to a later day');
    assert.deepEqual((await call('GET', `/patients/${p.id}/day?date=${DAY}`)).rest, [{ id: moved.id, date: DAY }]);
    const book = await raw('POST', '/appointments/one', { patient_id: p.id, therapy_id: therapy.id, date: DAY, start_time: '14:00', staff_id: asha.id, room_id: room.id });
    assert.equal(book.status, 409, 'a treatment was booked on a day off');
    await call('DELETE', `/timeoff/${moved.id}`);
    assert.equal((await now()).scheduled_date.toISOString(), at(DAY).toISOString(), 'Undo puts it back');

    const gone = await rest(true);
    assert.equal((await now()).status, 'cancelled');
    await call('DELETE', `/timeoff/${gone.id}`);
    assert.equal((await now()).status, 'confirmed', 'Undo restores it');

    // A lighter day: two that day, one kept. The other goes to the first later day that takes it, not the 13th, a day the doctor ruled out.
    const gentle = await call('POST', '/therapies', { name: `${TAG} Shiro`, duration_minutes: 30 });
    await prisma.staff.update({ where: { id: asha.id }, data: { specializations: [therapy.id, gentle.id] } });
    const kept = await prisma.appointment.create({ data: { patient_id: p.id, therapy_id: gentle.id, staff_id: asha.id, room_id: room.id, co_staff_ids: [], scheduled_date: at(DAY), start_time: '14:00', duration_minutes: 30, session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
    await prisma.patient.update({ where: { id: p.id }, data: { treatment_limits: { rest_days: [{ date: '2030-06-13' }] } } });
    const choices = await call('GET', `/patients/${p.id}/lighter-day?date=${DAY}`) as { id: string; later: string }[];
    assert.deepEqual(choices.map((c) => c.id), [a.id, kept.id]);
    assert.ok(choices[0].later > '2030-06-13', 'offered a later day, never the one ruled out');
    const light = await call('POST', `/patients/${p.id}/lighter-day`, { date: DAY, off: [a.id] });
    assert.deepEqual([light.moved, light.cancelled], [1, 0]);
    assert.equal((await now()).scheduled_date.toISOString().slice(0, 10), choices[0].later);
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: kept.id } })).scheduled_date.toISOString(), at(DAY).toISOString(), 'the one kept stays');
    const [entry] = await log();
    assert.equal(entry.text, `A lighter day for ${p.name} on Wed 12 Jun: 1 treatment taken off`);
    assert.equal(entry.undo, light.batch_id);
    assert.equal((await raw('POST', `/patients/${p.id}/lighter-day`, { date: DAY, off: [a.id] })).status, 409, 'already off that day');
    await call('POST', '/replan/undo', { batch_id: light.batch_id });
    assert.equal((await now()).scheduled_date.toISOString(), at(DAY).toISOString(), 'one Undo puts it back');
    console.log('PASS restDay');
  } finally {
    await tidy(prisma).catch(() => {});
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
