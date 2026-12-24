/**
 * Given against promised: the card counts each therapy a plan promised, what was
 * given, is booked and is owed, and a second plan over the same days makes good.
 *
 * Its own days in 2030, tidied afterwards. Needs a running server: API_BASE.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { requireDemoData } from './demoGuard.js';

const API_BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;
const TAG = 'Givenplan';
const DAY = '2030-08-07';
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = (n: number) => new Date(at(DAY).getTime() + n * 86400000).toISOString().slice(0, 10);
const allWeek = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { start: '09:00', end: '18:00' }]));

async function tidy(prisma: PrismaClient) {
  const patients = (await prisma.patient.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  await prisma.auditLog.deleteMany({ where: { action: { startsWith: 'stay_plan' }, entity_id: { in: patients } } });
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
    const call = async (method: string, path: string, body?: unknown) => { const res = await fetch(`${API_BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined }); assert.ok(res.ok, `${method} ${path}: ${res.status} ${await res.clone().text()}`); return res.json(); };

    const abhy = await call('POST', '/therapies', { name: `${TAG} Abhyanga`, duration_minutes: 60 });
    const asha = await call('POST', '/staff', { name: `${TAG} Asha`, gender: 'female', specializations: [abhy.id], weekly_schedule: allWeek });
    const room = await call('POST', '/rooms', { name: `${TAG} Room`, weekly_schedule: allWeek });
    const p = await call('POST', '/patients', { name: `${TAG} Meera`, gender: 'female', stay: { start_date: DAY, end_date: day(20) } });
    const count = async () => (await call('GET', `/patients/${p.id}/day?date=${DAY}`)).given.map((g: { promised: number; given: number; booked: number; owed: number }) => [g.promised, g.given, g.booked, g.owed]);
    const plan = (date: string, days: number, sessions: number) => call('POST', `/patients/${p.id}/next-week`, { date, days, review: false, fresh: true, lines: [{ from_therapy_id: abhy.id, therapy_id: abhy.id, sessions }] });
    assert.deepEqual(await count(), [], 'no plan, nothing promised');

    const first = await plan(DAY, 7, 7);
    const rows = await prisma.appointment.findMany({ where: { id: { in: first.ids } }, orderBy: { scheduled_date: 'asc' } });
    const n = rows.length;
    assert.ok(n >= 5, 'a week of treatments');
    assert.deepEqual(await count(), [[n, 0, n, 0]]);
    await prisma.appointment.update({ where: { id: rows[0].id }, data: { status: 'completed' } });
    await prisma.appointment.update({ where: { id: rows[1].id }, data: { status: 'cancelled' } });
    await prisma.appointment.update({ where: { id: rows[2].id }, data: { status: 'no_show' } });
    assert.deepEqual(await count(), [[n, 1, n - 3, 2]], 'one given, two owed');

    // One made good by hand, and a plan for later days that adds to the promise.
    const lost = rows[1].scheduled_date.toISOString().slice(0, 10);
    await prisma.appointment.create({ data: { patient_id: p.id, therapy_id: abhy.id, staff_id: asha.id, room_id: room.id, co_staff_ids: [], scheduled_date: at(lost), start_time: '16:00', duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
    assert.deepEqual(await count(), [[n, 1, n - 2, 1]]);
    const second = await plan(day(7), 7, 7);
    assert.deepEqual(await count(), [[n + second.count, 1, n - 2 + second.count, 1]], 'later days add to it');
    await call('POST', `/patients/${p.id}/next-week/undo`, { undo_id: second.undo_id });
    assert.deepEqual(await count(), [[n, 1, n - 2, 1]], 'a plan undone promises nothing');

    // A plan over the same days makes good the first: not promised twice.
    await prisma.appointment.updateMany({ where: { id: { in: rows.slice(3).map((r) => r.id) } }, data: { status: 'cancelled' } });
    const again = await plan(rows[2].scheduled_date.toISOString().slice(0, 10), 3, 3);
    const [[promised, given, booked, owed]] = await count();
    assert.deepEqual([promised, given, booked], [n, 1, 1 + again.count]);
    assert.equal(owed, n - 2 - again.count);
    console.log('PASS given');
  } finally {
    await tidy(prisma).catch(() => {});
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
