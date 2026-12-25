/**
 * The Log (#130): a change made in the app is its newest line, in words; a
 * fix from the day's check can be undone from it, and once undone it says so
 * and offers no Undo.
 *
 * Its own day in 2030, tidied afterwards. Needs a running server: API_BASE.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { requireDemoData } from './demoGuard.js';

const API_BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;
const TAG = 'Logtest';
const STARTED = new Date();
const DAY = '2030-08-14';
const allWeek = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { start: '09:00', end: '18:00' }]));

async function tidy(prisma: PrismaClient) {
  const patients = (await prisma.patient.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  const appts = (await prisma.appointment.findMany({ where: { patient_id: { in: patients } }, select: { id: true } })).map((a) => a.id);
  // A day-check batch is filed under its first treatment, so this takes those too.
  await prisma.auditLog.deleteMany({ where: { entity_id: { in: appts } } });
  await prisma.appointment.deleteMany({ where: { id: { in: appts } } });
  await prisma.dietPlan.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.patientStay.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.patient.deleteMany({ where: { id: { in: patients } } });
  const staff = (await prisma.staff.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((x) => x.id);
  await prisma.timeOff.deleteMany({ where: { entity_id: { in: staff } } });
  await prisma.auditLog.deleteMany({ where: { action: 'write', timestamp: { gte: STARTED } } });
  await prisma.staff.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.therapyRoom.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.therapy.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function main() {
  const prisma = new PrismaClient();
  try {
    await requireDemoData(prisma);
    await tidy(prisma);
    const { token } = await (await fetch(`${API_BASE}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }),
    })).json();
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${API_BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
      assert.ok(res.ok, `${method} ${path}: ${res.status} ${await res.clone().text()}`);
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    };
    // The middleware writes its row once the response has gone, so give it a moment.
    const log = async () => (await new Promise((r) => setTimeout(r, 200)), await call('GET', '/log')).entries as { id: string; text: string; undo: string | null; undone: boolean }[];

    const therapy = await prisma.therapy.create({ data: { name: `${TAG} Abhyanga`, duration_minutes: 60 } });
    const asha = await prisma.staff.create({ data: { name: `${TAG} Asha`, gender: 'female', specializations: [therapy.id], weekly_schedule: allWeek } });
    const [roomA, roomB] = await Promise.all(['A', 'B'].map((n) => prisma.therapyRoom.create({ data: { name: `${TAG} Room ${n}`, weekly_schedule: allWeek } })));
    const rekha = await prisma.patient.create({ data: { name: `${TAG} Rekha`, gender: 'female' } });
    await prisma.patientStay.create({ data: { patient_id: rekha.id, start_date: new Date(`${DAY}T00:00:00.000Z`), end_date: new Date(`${DAY}T00:00:00.000Z`), duration_days: 1 } });
    const appt = await prisma.appointment.create({ data: {
      patient_id: rekha.id, therapy_id: therapy.id, staff_id: asha.id, room_id: roomA.id, scheduled_date: new Date(`${DAY}T00:00:00.000Z`),
      start_time: '10:00', duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'pending', assignment_type: 'manual',
    } });

    await call('PUT', `/appointments/${appt.id}`, { start_time: '11:00' });
    let top = (await log())[0];
    assert.equal(top.text, `${rekha.name}'s ${therapy.name}: Start time changed from 10:00 to 11:00`);
    assert.equal(top.undo, null, 'an edit has its own Undo on the card, not here');

    const { batch_id } = await call('POST', '/day-check/accept', { date: DAY, moves: [{ appointment_id: appt.id, staff_id: asha.id, co_staff_ids: [], room_id: roomB.id, start_time: '11:00', date: DAY }] });
    top = (await log())[0];
    assert.equal(top.text, `${rekha.name}'s ${therapy.name}: Room changed from ${roomA.name} to ${roomB.name} (the day's check)`);
    assert.equal(top.undo, batch_id, 'the newest batch can be undone from the Log');

    await call('POST', '/replan/undo', { batch_id: top.undo });
    const after = (await log()).find((e) => e.id === batch_id)!;
    assert.ok(after.undone && after.text.endsWith('(undone)') && after.undo === null, `once undone: ${JSON.stringify(after)}`);
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } })).room_id, roomA.id);

    // Every other write is a line too (#411): a room added, a leave recorded.
    await call('POST', '/rooms', { name: `${TAG} Room C` });
    assert.equal((await log())[0].text, `Room ${TAG} Room C added`);
    await call('POST', '/timeoff', { entity_type: 'staff', entity_id: asha.id, date: DAY, description: 'Sick', plan: false });
    assert.match((await log())[0].text, new RegExp(`^Leave for ${asha.name} added, \\w{3} \\d+ \\w{3}$`), 'a leave line does not say when (#479)');

    // A removal names what went, read before it was gone (#435).
    const leave = await prisma.timeOff.findFirstOrThrow({ where: { entity_id: asha.id } });
    await call('DELETE', `/timeoff/${leave.id}`);
    assert.match((await log())[0].text, new RegExp(`^Leave for ${asha.name} removed, \\w{3} \\d+ \\w{3}$`));
    const roomC = await prisma.therapyRoom.findFirstOrThrow({ where: { name: `${TAG} Room C` } });
    await call('DELETE', `/rooms/${roomC.id}`);
    assert.equal((await log())[0].text, `Room ${TAG} Room C removed`);

    // Sharing a link is not a change; renewing it is, and a batch of therapies names them (#461).
    await call('POST', `/patients/${rekha.id}/link`);
    assert.equal((await log())[0].text, `Room ${TAG} Room C removed`, 'sharing the same link was logged as a change');
    await call('POST', `/patients/${rekha.id}/link?renew=1`);
    assert.equal((await log())[0].text, `${rekha.name}'s private link renewed, the old one stopped`);
    await call('POST', '/therapies/import', { items: [{ name: `${TAG} Nasya`, duration_minutes: 30 }, { name: `${TAG} Kavala`, duration_minutes: 20 }] });
    assert.equal((await log())[0].text, `2 therapies added: ${TAG} Nasya, ${TAG} Kavala`);

    // A stay's line says which part changed, not only that it did (#499).
    const stayId = (await prisma.patientStay.findFirstOrThrow({ where: { patient_id: rekha.id } })).id;
    await call('PUT', `/patients/${rekha.id}/stays/${stayId}`, { start_date: DAY, end_date: DAY });
    assert.match((await log())[0].text, new RegExp(`^${rekha.name}'s stay: dates \\w{3} \\d+ \\w{3} to \\w{3} \\d+ \\w{3}$`));
    await call('PATCH', `/patients/${rekha.id}/stays/${stayId}/form-c`, { filed: true });
    assert.equal((await log())[0].text, `${rekha.name}'s Form C marked filed`);

    // A meal says whose and which day; it read "Diet plan added".
    await call('POST', '/dietplans', { patient_id: rekha.id, date: DAY, meal_time: 'lunch', description: 'Rice gruel' });
    assert.match((await log())[0].text, new RegExp(`^${rekha.name}'s lunch changed, \\w{3} \\d+ \\w{3}$`));

    // A shortened stay's treatments are not put back from the Log: the stay would stay short.
    await call('PUT', `/patients/${rekha.id}/stays/${stayId}`, { start_date: DAY, end_date: '2030-08-16' });
    await prisma.appointment.create({ data: { patient_id: rekha.id, therapy_id: therapy.id, staff_id: asha.id, room_id: roomA.id, scheduled_date: new Date('2030-08-16T00:00:00.000Z'), start_time: '10:00', duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'pending', assignment_type: 'manual' } });
    const cut = await call('PUT', `/patients/${rekha.id}/stays/${stayId}`, { start_date: DAY, end_date: DAY, cancel_after: true });
    const line = (await log()).find((e) => e.id === cut.batch_id)!;
    assert.match(line.text, new RegExp(`^${rekha.name}'s stay changed from .* to .*: 1 treatment cancelled$`));
    assert.equal(line.undo, null);

    console.log("Log: an edit is the newest line in words, so is a room or leave added, the day check's fix can be undone from it, and then says (undone).");
  } finally {
    await tidy(prisma).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
