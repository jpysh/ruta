/**
 * After the setup wizard, the centre can work.
 *
 * This checks the outcome, not the screens, so it survives the wizard being
 * rewritten (#60): once the wizard's save has gone through, the centre has
 * therapies, rooms, therapists, opening hours and a timezone, setup is marked
 * complete, and the first day sheet prints under the centre's own name.
 *
 * It sends exactly what the wizard sends on "Keep the example data", then puts
 * the centre's settings back. The "start empty" path is not run here: today it
 * deletes the demo centre every other test needs, and #60 is changing what it
 * keeps. Add it when #60 lands.
 *
 * Needs a running server and its database: API_BASE and DATABASE_URL.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { attentionFor } from '../attention.js';
import { setKind } from '../kinds/index.js';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { requireDemoData } from './demoGuard.js';
import { nextConsultations } from '../cardChoices.js';
import { gives } from '../availability.js';
import { autoSchedule } from '../scheduler.js';
import { NotExample, wipeDemo, makeItMine, EXAMPLE_ADDRESS, exampleLogo } from '../demoData.js';

const API_BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;
const ADMIN_EMAIL = process.env.TEST_ADMIN_EMAIL || 'admin@example.com';
const ADMIN_PASSWORD = process.env.TEST_ADMIN_PASSWORD || 'demo1234';

async function main() {
  const prisma = new PrismaClient();
  const login = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  assert.ok(login.ok, `Sign-in failed with ${login.status}. Is the server seeded?`);
  const { token } = await login.json();
  const api = (path: string, init: RequestInit = {}) => fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });

  await requireDemoData(prisma);
  // A centre showing its example offers Make it mine (#728); the public demo is the only exception.
  const support = await (await fetch(`${API_BASE}/public/support`)).json();
  assert.equal(support.example, process.env.DEMO_MODE !== 'true', 'An example centre does not say so to its admin');
  const before = await (await api('/settings')).json();
  try {
    // The wizard's own payload: step 1, step 2, then the demo-data choice.
    const wizard = {
      centre_name: 'Onboarding Test Centre',
      address: null,
      timezone: 'Europe/Prague',
      opening_time: '09:00',
      closing_time: '20:00',
      slot_minutes: 30,
      working_days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
      logo: null,
      setup_complete: true,
    };
    const saved = await api('/settings', { method: 'PUT', body: JSON.stringify(wizard) });
    assert.ok(saved.ok, `The wizard's save was refused: ${saved.status} ${await saved.text()}`);

    const after = await (await api('/settings')).json();
    assert.equal(after.setup_complete, true, 'Setup is not marked complete');
    assert.equal(after.timezone, 'Europe/Prague', 'The timezone was not kept');
    assert.equal(after.opening_time, '09:00');
    assert.equal(after.closing_time, '20:00');
    assert.equal(after.working_days.length, 7, 'The working days were not kept');

    // The currency in front of a price is the centre's (#609): kept when the wizard leaves it out, set, and bounded.
    assert.equal(after.currency, before.currency, 'The wizard changed the currency it never sent');
    const dollars = await api('/settings', { method: 'PUT', body: JSON.stringify({ ...wizard, currency: '$' }) });
    assert.ok(dollars.ok, `A dollar sign was refused: ${dollars.status}`);
    assert.equal((await (await api('/settings')).json()).currency, '$', 'The currency was not kept');
    assert.equal((await api('/settings', { method: 'PUT', body: JSON.stringify({ ...wizard, currency: 'TOOLONG' }) })).status, 400, 'A seven-letter currency was accepted');

    assert.ok(await prisma.therapy.count() > 0, 'The centre has no therapies');
    assert.ok(await prisma.therapyRoom.count({ where: { is_active: true } }) > 0, 'The centre has no rooms');
    assert.ok(await prisma.staff.count({ where: { is_active: true } }) > 0, 'The centre has no therapists');

    const sheet = await api('/daily-schedule-pdf?date=2030-01-16');
    assert.ok(sheet.ok, `The first day sheet did not print: ${sheet.status}`);
    const text = execFileSync('pdftotext', ['-', '-'], { input: Buffer.from(await sheet.arrayBuffer()) }).toString();
    assert.match(text, /Onboarding Test Centre/, 'The day sheet does not carry the centre\'s name');

    // The wizard's recommended start (#60): the example people and bookings go, its therapies
    // and rooms stay, so the centre can book as soon as it adds a therapist and a resident.
    // Run inside a transaction that is rolled back: the other tests need the demo centre.
    const ROLLBACK = new Error('rollback');
    await prisma.$transaction(async (tx) => {
      await wipeDemo(tx, ['therapies', 'rooms']);
      assert.equal(await tx.patient.count(), 0, 'Starting your own centre kept the example residents');
      assert.equal(await tx.staff.count(), 0, 'Starting your own centre kept the example therapists');
      assert.equal(await tx.appointment.count(), 0, 'Starting your own centre kept the example bookings');
      assert.ok(await tx.therapy.count() > 0, 'Starting your own centre lost the example therapies');
      assert.ok(await tx.therapyRoom.count() > 0, 'Starting your own centre lost the example rooms');
      throw ROLLBACK;
    }, { timeout: 120000 }).catch((e) => { if (e !== ROLLBACK) throw e; });
    // Per module (#108): keeping the team keeps their leave; keeping events keeps them without the residents they named.
    await prisma.$transaction(async (tx) => {
      const leave = await tx.timeOff.count({ where: { entity_type: 'staff' } });
      const events = await tx.programEvent.count();
      await wipeDemo(tx, ['team', 'events']);
      assert.equal(await tx.patient.count(), 0, 'Keeping the team kept the example residents');
      assert.equal(await tx.therapy.count(), 0, 'Therapies not kept were not cleared');
      assert.ok(await tx.staff.count() > 0, 'Keeping the team lost the therapists');
      assert.equal(await tx.timeOff.count({ where: { entity_type: 'staff' } }), leave, "Keeping the team lost their leave");
      assert.equal(await tx.programEvent.count(), events, 'Keeping events lost some');
      assert.equal(await tx.programEvent.count({ where: { NOT: { patient_ids: { isEmpty: true } } } }), 0, 'A kept event still names a resident who is gone');
      throw ROLLBACK;
    }, { timeout: 120000 }).catch((e) => { if (e !== ROLLBACK) throw e; });
    // A centre's own data is never deleted by a second setup, an old tab or an old email.
    await prisma.$transaction(async (tx) => {
      await tx.settings.update({ where: { id: 'singleton' }, data: { demo_data: false } });
      const before = await tx.patient.count();
      await assert.rejects(wipeDemo(tx), NotExample, 'A real centre was wiped');
      await assert.rejects(makeItMine(tx, { centre_name: 'Again', kind: 'naturopathy', team: [], rooms: [], consult_room: 'OPD', therapy_ids: [] }), NotExample, 'Setup for another kind wiped a real centre');
      assert.equal(await tx.patient.count(), before);
      throw ROLLBACK;
    }).catch((e) => { if (e !== ROLLBACK) throw e; });
    // Make it mine (#729): the admin's team, the rooms and therapies they ticked, and nothing of the example's people.
    await prisma.$transaction(async (tx) => {
      const rooms = await tx.therapyRoom.findMany({ where: { is_active: true }, take: 3 });
      const therapies = await tx.therapy.findMany({ where: { is_active: true, is_consultation: false }, take: 5 });
      await tx.settings.update({ where: { id: 'singleton' }, data: { address: EXAMPLE_ADDRESS, logo: exampleLogo() } });
      await tx.timeOff.create({ data: { entity_type: 'room', entity_id: rooms[0].id, date: new Date('2030-01-16'), description: 'Plumbing repair' } });
      await makeItMine(tx, {
        centre_name: 'Mine Test Centre',
        team: [{ name: 'Dr Asha', gender: 'female', doctor: true }, { name: 'Ravi', gender: 'male', doctor: false }, { name: 'Lata', gender: 'female', doctor: false }],
        rooms: [{ id: rooms[0].id, name: 'Lotus' }, { id: rooms[1].id, name: rooms[1].name }], consult_room: 'OPD',
        therapy_ids: therapies.slice(0, 3).map((t) => t.id), new_therapies: ['Kati Basti'], opening_time: '07:00', closing_time: '19:00',
      });
      assert.equal(await tx.patient.count(), 0, 'Make it mine kept the example residents');
      assert.deepEqual((await tx.staff.findMany({ orderBy: { name: 'asc' } })).map((s) => `${s.name} ${s.role}`), ['Dr Asha doctor', 'Lata therapist', 'Ravi therapist']);
      assert.deepEqual((await tx.therapyRoom.findMany({ where: { is_active: true, NOT: { name: 'OPD' } } })).map((r) => r.id).sort(), [rooms[0].id, rooms[1].id].sort(), 'An unticked room is still in use');
      assert.equal((await tx.therapyRoom.findUnique({ where: { id: rooms[0].id } }))?.name, 'Lotus', 'A renamed room kept its old name');
      const active = await tx.therapy.findMany({ where: { is_active: true } });
      assert.equal(active.filter((t) => !t.is_consultation).length, 4, 'An unticked therapy is still offered, or a pasted one is missing');
      assert.ok(active.some((t) => t.is_consultation), 'The consultation was switched off; no resident could be seen');
      const ravi = await tx.staff.findFirst({ where: { name: 'Ravi' } });
      const later = await tx.therapy.create({ data: { name: 'Added Later Test', duration_minutes: 60, required_amenities: [] } });
      assert.deepEqual([...active, later].filter((t) => !t.is_consultation && !gives(ravi!, t)).map((t) => t.name), [], 'A new therapist cannot give a ticked, pasted or later therapy');
      const s = await tx.settings.findUnique({ where: { id: 'singleton' } });
      assert.equal(s?.demo_data, false); assert.equal(s?.setup_complete, true); assert.equal(s?.centre_name, 'Mine Test Centre');
      assert.deepEqual([s?.opening_time, s?.closing_time], ['07:00', '19:00'], 'The hours asked for in setup were not kept (#1418)');
      // Hours asked for are hours offered: staff and rooms with none of their own keep the centre's, not 09:00 to 18:00.
      const client = tx as unknown as typeof prisma;
      assert.equal((await nextConsultations('2030-01-16', null, client))[0]?.start_time, '07:00', 'A centre open at 07:00 is not offered a consultation then (#1418)');
      const early = await tx.patient.create({ data: { name: 'Early Test', gender: 'male', Stays: { create: { start_date: new Date('2030-01-16'), end_date: new Date('2030-01-20'), duration_days: 5 } } } });
      const planned = await autoSchedule({ patient_id: early.id, therapy_id: active.find((t) => t.name === 'Kati Basti')!.id, total_sessions: 1, start_date: '2030-01-16', end_date: '2030-01-20', preferred_time_range: { start: '07:00', end: '08:30' }, now: '2030-01-01T00:00:00.000Z', preview_only: true }, client) as { success: boolean };
      assert.equal(planned.success, true, `The planner has no time before 09:00 in a centre open at 07:00: ${JSON.stringify(planned)}`);
      assert.deepEqual((await tx.therapyRoom.findMany({ where: { is_active: true } })).map((r) => r.weekly_schedule).filter((w) => Object.keys(w as object).length), [], "A kept room still has the example's hours (#1418)");
      assert.equal(await tx.accommodationType.count({ where: { name: { in: ['Trishul House', 'Nanda House'] }, notes: { startsWith: 'Example' } } }), 0, "The example's house names stayed (#1418)");
      assert.deepEqual([s?.address, s?.logo], [null, null], "The new centre kept the example's address or logo (#1412)");
      assert.equal(await tx.timeOff.count({ where: { entity_type: 'room' } }), 0, 'A kept room is still out of use from the example (#1412)');
      throw ROLLBACK;
    }, { timeout: 120000 }).catch((e) => { if (e !== ROLLBACK) throw e; });
    // Another kind (#1453): its own lists come in, the example's go, and a diet the centre has edited stays.
    await prisma.$transaction(async (tx) => {
      const sattvic = await tx.dietTemplate.update({ where: { name: 'General sattvic plan' }, data: { therapy_lunch: 'Our own lunch' } });
      await makeItMine(tx, { centre_name: 'Nature Test', kind: 'naturopathy', team: [{ name: 'Dr Asha', gender: 'female', doctor: true }, { name: 'Ravi', gender: 'male', doctor: false }],
        rooms: [{ id: 'Hydrotherapy Room 1', name: 'Baths' }, { id: 'Massage Room 1', name: 'Massage' }], consult_room: 'OPD', therapy_ids: ['Hip Bath', 'Full Body Massage'], new_therapies: ['Sun Bath'], classes: ['Lunch'] });
      assert.deepEqual((await tx.therapy.findMany({ orderBy: { name: 'asc' } })).map((t) => t.name), ['Consultation', 'Full Body Massage', 'Hip Bath', 'Sun Bath'], "the example's therapies stayed, or one is missing");
      assert.deepEqual((await tx.therapyRoom.findMany({ orderBy: { name: 'asc' } })).map((r) => r.name), ['Baths', 'Massage', 'OPD']);
      assert.ok((await tx.therapyRoom.findFirstOrThrow({ where: { name: 'Baths' } })).amenities.includes('hip_bath_tub'), 'a renamed room lost its equipment');
      assert.deepEqual((await tx.programEvent.findMany()).map((e) => e.activity_name), ['Lunch']);
      const diets = await tx.dietTemplate.findMany({ orderBy: { name: 'asc' } });
      assert.deepEqual(diets.map((d) => d.name), ['Constructive diet', 'Eliminative diet (juices and liquids)', 'General sattvic plan', 'Soothing diet'], 'an untouched Ayurveda diet stayed, or the edited one went');
      assert.deepEqual(diets.filter((d) => d.purpose === 'everyday').map((d) => d.id), [sattvic.id], 'one everyday plan: the one the centre made its own');
      assert.ok((await tx.package.findMany()).every((p) => p.name.startsWith('Nature cure')), 'an untouched Panchakarma package stayed');
      assert.equal((await tx.settings.findUniqueOrThrow({ where: { id: 'singleton' } })).centre_kind, 'naturopathy');
      // The facts, not the kind, decide the reminders: no doctor, no review or discharge reminder until the admin turns one on.
      const on = async () => (await attentionFor(tx as unknown as typeof prisma, '2030-01-16')).rules.filter((r) => r.on).map((r) => r.id);
      assert.ok((await on()).includes('review_due') && (await on()).includes('leaves_today'));
      await tx.settings.update({ where: { id: 'singleton' }, data: { doctor_sees_guests: false, attention_rules: { no_diet: { on: true } } } });
      const quiet = await on();
      assert.ok(!['review_due', 'leaves_today', 'round_plan', 'next_week', 'follow_up'].some((id) => quiet.includes(id)), 'a centre with no doctor is reminded of one');
      assert.ok(quiet.includes('no_diet') && quiet.includes('form_c') && quiet.includes('day'), 'a reminder the admin turned on, or one that needs no doctor, went');
      await setKind(tx, 'ayurveda');
      assert.equal((await tx.settings.findUniqueOrThrow({ where: { id: 'singleton' } })).doctor_sees_guests, true, 'a new kind sets both facts');
      throw ROLLBACK;
    }, { timeout: 120000 }).catch((e) => { if (e !== ROLLBACK) throw e; });
    // One treatment room kept: the doctor still has an OPD room, and the treatment room is left as it was (#1147).
    await prisma.$transaction(async (tx) => {
      const consult = await tx.therapy.findFirstOrThrow({ where: { is_consultation: true } });
      const fits = (r: { amenities: string[] }) => consult.required_amenities.every((a) => r.amenities.includes(a));
      const room = (await tx.therapyRoom.findMany({ where: { is_active: true } })).find((r) => !fits(r))!;
      const therapy = await tx.therapy.findFirstOrThrow({ where: { is_active: true, is_consultation: false } });
      await makeItMine(tx, { centre_name: 'One Room', team: [{ name: 'Dr Asha', gender: 'female', doctor: true }, { name: 'Ravi', gender: 'male', doctor: false }], rooms: [{ id: room.id, name: room.name }], consult_room: 'OPD', therapy_ids: [therapy.id] });
      const active = await tx.therapyRoom.findMany({ where: { is_active: true } });
      assert.deepEqual(active.filter(fits).map((r) => r.name), ['OPD'], 'Get started did not keep exactly one OPD room');
      assert.deepEqual((await tx.therapyRoom.findUniqueOrThrow({ where: { id: room.id } })).amenities, room.amenities, 'The treatment room was given consultation equipment');
      throw ROLLBACK;
    }, { timeout: 120000 }).catch((e) => { if (e !== ROLLBACK) throw e; });
    assert.ok(await prisma.patient.count() > 0, 'The rollback did not put the demo centre back');

    console.log('Onboarding: settings kept, setup complete, centre has what it needs, day sheet prints; starting your own centre keeps the therapies and rooms; Make it mine leaves the admin\'s team, rooms and therapies.');
  } finally {
    const { centre_name, address, timezone, opening_time, closing_time, slot_minutes, working_days, logo, setup_complete, currency } = before;
    await api('/settings', {
      method: 'PUT',
      body: JSON.stringify({ centre_name, address, timezone, opening_time, closing_time, slot_minutes, working_days, logo, setup_complete, currency }),
    });
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
