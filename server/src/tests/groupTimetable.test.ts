/**
 * An earlier group's timetable for a new group: by day of stay, on its own dates and length, nobody double-booked.
 * Its own people, rooms and days in 2030, tidied afterwards. Needs a running server: API_BASE.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { loadProgramme } from '../programme.js';
import { requireDemoData } from './demoGuard.js';

const API_BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;
const TAG = 'Timetabletest';
const [OLD, NEW] = [`${TAG} March`, `${TAG} April`];
const day = (d: string) => new Date(`2030-${d}T00:00:00.000Z`);
const prisma = new PrismaClient();

const tidy = async () => {
  const mine = { where: { name: { startsWith: TAG } } };
  const ids = (await prisma.patient.findMany(mine)).map((p) => p.id);
  await prisma.appointment.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.dietPlanSegment.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.patientStay.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.patient.deleteMany({ where: { id: { in: ids } } });
  await prisma.programEvent.deleteMany({ where: { OR: [{ group_name: { startsWith: TAG } }, { activity_name: { startsWith: TAG } }] } });
  await prisma.timeOff.deleteMany({ where: { entity_id: { in: (await prisma.staff.findMany(mine)).map((s) => s.id) } } });
  await prisma.staff.deleteMany(mine);
  await prisma.therapyRoom.deleteMany(mine);
};

try {
  await requireDemoData(prisma);
  await tidy();
  const { token } = await (await fetch(`${API_BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
  const raw = (method: string, path: string, body?: unknown) => fetch(`${API_BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const call = async (method: string, path: string, body?: unknown) => { const r = await raw(method, path, body); assert.ok(r.ok, `${method} ${path}: ${r.status} ${await r.clone().text()}`); return r.json(); };
  const person = (n: string) => prisma.staff.create({ data: { name: `${TAG} ${n}`, gender: 'female', specializations: [], weekly_schedule: {} } });
  const [tara, uma, vera] = [await person('Tara'), await person('Uma'), await person('Vera')];
  const hall = await prisma.therapyRoom.create({ data: { name: `${TAG} Hall`, amenities: [], weekly_schedule: {} } });
  const guest = (n: string, group_name: string, start_date: string, end_date: string) => call('POST', '/patients', { name: `${TAG} ${n}`, gender: 'female', group_name, stay: { start_date, end_date } });
  await guest('Asha', OLD, '2030-03-01', '2030-03-07');
  const bina = await guest('Bina', NEW, '2030-04-10', '2030-04-14');

  // March: a week. Before opening, so nothing of the example's is on.
  const add = (activity_name: string, start_time: string, end_time: string, over: object = {}) => call('POST', '/groups/programme', { name: OLD, activity_name: `${TAG} ${activity_name}`, start_time, end_time, ...over });
  await add('yoga', '05:00', '06:00', { staff_ids: [tara.id], room_id: hall.id });
  await add('hike', '02:00', '04:00', { from_day: 2, to_day: 2, staff_ids: [tara.id] });
  await add('talk', '02:00', '03:00', { from_day: 6, to_day: 6 });
  await add('circle', '04:00', '04:45', { from_day: -1, to_day: -1, staff_ids: [uma.id], room_id: hall.id });
  assert.equal((await raw('POST', '/groups/programme', { name: OLD, activity_name: `${TAG} clash`, start_time: '05:30', end_time: '06:30', staff_ids: [tara.id] })).status, 409, 'one teacher, two classes at once');

  // April: five days. Tara is on leave on one of them, Uma leads the centre's own class on the last, and the hall is booked once.
  await prisma.timeOff.create({ data: { entity_type: 'staff', entity_id: tara.id, date: day('04-12'), description: 'Leave' } });
  await prisma.programEvent.create({ data: { activity_name: `${TAG} sitting`, date: day('04-14'), start_time: '04:30', end_time: '05:00', staff_scope: 'custom', staff_id: uma.id, staff_ids: [uma.id], required_amenities: [], weekdays: [], patient_ids: [] } });
  const therapy = await prisma.therapy.findFirstOrThrow({ where: { is_consultation: false } });
  await prisma.appointment.create({ data: { patient_id: bina.id, therapy_id: therapy.id, staff_id: vera.id, room_id: hall.id, scheduled_date: day('04-13'), start_time: '05:30', duration_minutes: 60, co_staff_ids: [], session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });

  assert.ok((await call('GET', `/groups/programme/earlier?name=${encodeURIComponent(NEW)}`)).some((g: { name: string; classes: number }) => g.name === OLD && g.classes === 4));
  type C = { activity_name: string; staff_ids: string[]; room_id: string | null; without: string[]; off: string[]; skip: string | null };
  const look = async () => Object.fromEntries((await call('GET', `/groups/programme/copy?name=${encodeURIComponent(NEW)}&from=${encodeURIComponent(OLD)}`)).map((c: C) => [c.activity_name.slice(TAG.length + 1), c])) as Record<string, C>;
  const seen = await look();
  assert.deepEqual([seen.yoga.staff_ids, seen.yoga.off], [[tara.id], [`${TAG} Tara is off on Fri 12 Apr`]], 'a day off in the week is said, not a clash');
  assert.deepEqual([seen.yoga.room_id, seen.yoga.without], [null, [`${TAG} Hall has a treatment on Sat 13 Apr`]]);
  assert.deepEqual([seen.hike.staff_ids, seen.hike.without], [[tara.id], []]);
  assert.deepEqual([seen.circle.staff_ids, seen.circle.room_id, seen.circle.without], [[], hall.id, [`${TAG} Uma has ${TAG} sitting on Sun 14 Apr`]]);
  assert.equal(seen.talk.skip, 'the group stays 5 days');
  assert.equal(await prisma.programEvent.count({ where: { group_name: NEW } }), 0, 'looking saves nothing');

  const made = await call('POST', '/groups/programme/copy', { name: NEW, from: OLD });
  assert.deepEqual([made.ids.length, made.without], [3, 2]);
  const on = async (d: string) => (await loadProgramme(prisma, day(d), day(d))).events.filter((e) => e.group_name === NEW && e.patient_ids.includes(bina.id)).map((e) => e.activity_name.slice(TAG.length + 1)).sort();
  assert.deepEqual([await on('04-10'), await on('04-11'), await on('04-14')], [['yoga'], ['hike', 'yoga'], ['circle', 'yoga']]);
  assert.equal((await call('POST', '/groups/programme/copy', { name: NEW, from: OLD })).ids.length, 0, 'copied twice, there once');

  // A class of April's is given to someone free, and refused to someone who is not.
  const yoga = (await prisma.programEvent.findFirstOrThrow({ where: { group_name: NEW, activity_name: `${TAG} yoga` } }));
  const put = (staff_ids: string[], start_time = '05:00') => raw('PUT', `/groups/programme/${yoga.id}`, { name: NEW, activity_name: yoga.activity_name, start_time, end_time: '06:00', from_day: 1, to_day: -1, staff_ids });
  assert.equal((await put([uma.id], '04:45')).status, 409);
  assert.equal((await put([uma.id])).status, 200, 'the sitting ends as the yoga begins');

  // Undo takes back the copy and nothing of March's.
  assert.equal((await raw('DELETE', `/groups/programme/${made.ids.join(',')}`)).status, 204);
  assert.deepEqual([await prisma.programEvent.count({ where: { group_name: NEW } }), await prisma.programEvent.count({ where: { group_name: OLD } })], [0, 4]);

  // The dates move to where the leader and the hall are taken: the move goes through and names the class, which is left as it was.
  await prisma.appointment.updateMany({ where: { patient_id: bina.id }, data: { scheduled_date: day('05-03') } });
  const sit = await call('POST', '/groups/programme', { name: NEW, activity_name: `${TAG} sit`, start_time: '05:00', end_time: '06:00', staff_ids: [tara.id], room_id: hall.id });
  await prisma.programEvent.update({ where: { id: sit.id }, data: { notes: 'Bring a shawl', required_amenities: ['mats'] } });
  await prisma.programEvent.create({ data: { activity_name: `${TAG} meeting`, date: day('05-01'), start_time: '05:00', end_time: '05:30', staff_scope: 'custom', staff_id: tara.id, staff_ids: [tara.id], required_amenities: [], weekdays: [], patient_ids: [] } });
  const kept = await prisma.programEvent.findUniqueOrThrow({ where: { id: sit.id } });
  const move = await call('POST', '/groups/move', { name: NEW, days: 20 });
  assert.deepEqual(move.taken, [{ id: sit.id, activity_name: `${TAG} sit`, start_time: '05:00', end_time: '06:00', why: [`${TAG} Tara has ${TAG} meeting on Wed 1 May`, `${TAG} Hall has a treatment on Fri 3 May`] }]);
  assert.deepEqual(await prisma.programEvent.findUniqueOrThrow({ where: { id: sit.id } }), kept);

  // Said on the sheet once, so "What needs you" keeps it until the class is changed.
  const needs = async () => (await call('GET', '/attention')).items.filter((i: { id: string }) => i.id === `class_taken:${sit.id}`).map((i: { what: string }) => i.what);
  assert.deepEqual(await needs(), [`${NEW}: ${TAG} Tara has ${TAG} meeting on Wed 1 May. ${TAG} Hall has a treatment on Fri 3 May`]);
  assert.equal((await raw('PUT', `/groups/programme/${sit.id}`, { name: NEW, activity_name: `${TAG} sit`, start_time: '03:00', end_time: '03:30', from_day: 1, to_day: -1, staff_ids: [tara.id], room_id: hall.id })).status, 200);
  assert.deepEqual(await needs(), []);
  await prisma.programEvent.update({ where: { id: sit.id }, data: kept });

  // Removed, its leader gone from the team meanwhile: Undo puts back exactly what was there.
  await prisma.staff.update({ where: { id: tara.id }, data: { is_active: false } });
  const gone = await call('DELETE', `/groups/programme/${sit.id}?keep=1`);
  await call('POST', '/groups/programme/restore', gone);
  assert.deepEqual(await prisma.programEvent.findUniqueOrThrow({ where: { id: sit.id } }), kept);
} finally {
  await tidy();
  await prisma.$disconnect();
}
console.log('groupTimetable: ok');
