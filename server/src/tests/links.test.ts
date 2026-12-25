/**
 * Private links (#219): a therapist, doctor or resident sees and records on
 * their own treatments only, with no sign-in, and a reissued link stops the old
 * one. Builds its own day in 2030 and removes it. Needs a running server.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const API = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;
const DAY = '2030-03-13';
const tag = `L${Date.now()}`;

const login = await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
const admin = { Authorization: `Bearer ${login.token}` };
const call = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`${API}${path}`, body === undefined ? { headers } : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const issue = async (kind: 'staff' | 'patients', id: string) => (await (await call(`/${kind}/${id}/link?renew=1`, {}, admin)).json()).token as string;
const shared = async (kind: 'staff' | 'patients', id: string) => (await (await call(`/${kind}/${id}/link`, {}, admin)).json()).token as string;

const therapy = await prisma.therapy.create({ data: { name: `Abhyanga ${tag}`, required_amenities: [], duration_minutes: 60, checklist: [{ text: 'Oil warmed', required: true }], vitals: ['bp', 'pulse'] } });
const consult = await prisma.therapy.create({ data: { name: `Consultation ${tag}`, required_amenities: [], duration_minutes: 20, is_consultation: true } });
const therapist = await prisma.staff.create({ data: { name: `Asha ${tag}`, gender: 'female', specializations: [therapy.id], weekly_schedule: {} } });
const other = await prisma.staff.create({ data: { name: `Meera ${tag}`, gender: 'female', phone: '98765 43210', specializations: [therapy.id], weekly_schedule: {} } });
const doctor = await prisma.staff.create({ data: { name: `Dr ${tag}`, gender: 'female', role: 'doctor', specializations: [consult.id], weekly_schedule: {} } });
const patient = await prisma.patient.create({ data: { name: `Rekha ${tag}`, gender: 'female' } });
const guest = await prisma.patient.create({ data: { name: `Sita ${tag}`, gender: 'female' } });
const extra: string[] = [];
const stays: string[] = [];
const leavers: string[] = [];
const book = (therapy_id: string, staff_id: string, start_time: string) => prisma.appointment.create({ data: {
  patient_id: patient.id, therapy_id, staff_id, scheduled_date: new Date(DAY), start_time,
  duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual',
} });
const mineA = await book(therapy.id, therapist.id, '10:00');
const theirs = await book(therapy.id, other.id, '12:00');
const visit = await book(consult.id, doctor.id, '09:00');

try {
  assert.equal((await call('/public/link/not-a-real-token-at-all-xyz')).status, 404, 'an unknown link is refused, without a sign-in prompt');
  assert.equal((await call(`/staff/${therapist.id}/link`, {})).status, 401, 'issuing a link needs the admin');

  // The phone comes back with the link, so the screen can offer Send on WhatsApp to them (#413).
  { const rr = await call(`/staff/${other.id}/link`, {}, admin); const jj = await rr.json(); assert.equal(jj.phone, "98765 43210", JSON.stringify([rr.status, jj])); }

  const t = await issue('staff', therapist.id);
  const day = await (await call(`/public/link/${t}?date=${DAY}`)).json();
  assert.equal(day.who.kind, 'therapist');
  assert.deepEqual(day.items.map((i: { id: string }) => i.id), [mineA.id], 'a therapist sees their own treatments only');
  // A class is on the link of whoever runs it and of a guest in house, never of a guest who is not (#1452). 13 March 2030 is a Wednesday.
  {
    const e = await prisma.programEvent.create({ data: { activity_name: `Yoga ${tag}`, start_time: '07:00', end_time: '08:00', recurrence: 'weekly', weekdays: ['wednesday'], staff_scope: 'custom', staff_id: therapist.id, staff_ids: [therapist.id], patients_scope: 'all', required_amenities: [], patient_ids: [] } });
    const s = await prisma.patientStay.create({ data: { patient_id: patient.id, start_date: new Date(DAY), end_date: new Date('2030-03-14'), duration_days: 2 } });
    try {
      const has = async (token: string, date = DAY) => ((await (await call(`/public/link/${token}?date=${date}`)).json()).classes as { name: string }[]).some((c) => c.name === `Yoga ${tag}`);
      assert.deepEqual([await has(t), await has(await shared('staff', other.id)), await has(await shared('patients', patient.id)), await has(await shared('patients', guest.id)), await has(t, '2030-03-14')], [true, false, true, false, false]);
    } finally { await prisma.patientStay.delete({ where: { id: s.id } }); await prisma.programEvent.delete({ where: { id: e.id } }); }
  }
  // Leaving early that day is on their link, as on the printed sheet (#745).
  { const off = await prisma.timeOff.create({ data: { entity_type: 'staff', entity_id: therapist.id, date: new Date(DAY), start_date: new Date(DAY), end_date: new Date(DAY), start_time: '14:00', end_time: '18:00', description: 'Leaving early' } });
    const d2 = await (await call(`/public/link/${t}?date=${DAY}`)).json();
    await prisma.timeOff.delete({ where: { id: off.id } });
    assert.deepEqual(d2.away, ['Not in 14:00–18:00 · Leaving early'], JSON.stringify(d2.away)); }
  // Only the part inside their shift is said; a leave wholly outside it is not said at all.
  { const wd = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][new Date(DAY).getUTCDay()];
    const was = (await prisma.staff.findUniqueOrThrow({ where: { id: therapist.id } })).weekly_schedule;
    await prisma.staff.update({ where: { id: therapist.id }, data: { weekly_schedule: { [wd]: { start: '10:00', end: '16:00' } } } });
    const mk = (a: string, b: string) => prisma.timeOff.create({ data: { entity_type: 'staff', entity_id: therapist.id, date: new Date(DAY), start_date: new Date(DAY), end_date: new Date(DAY), start_time: a, end_time: b, description: `${a} off` } });
    const offs = [await mk('14:00', '20:00'), await mk('06:00', '09:00')];
    const d3 = await (await call(`/public/link/${t}?date=${DAY}`)).json();
    await prisma.timeOff.deleteMany({ where: { id: { in: offs.map((o) => o.id) } } });
    await prisma.staff.update({ where: { id: therapist.id }, data: { weekly_schedule: was ?? {} } });
    assert.deepEqual(d3.away, ['Not in 14:00–16:00 · 14:00 off'], JSON.stringify(d3.away)); }
  assert.deepEqual(day.items[0].checklist, [{ text: 'Oil warmed', required: true, done: false }]);
  // Away all day with a treatment still on their name: the link says so above it (#760).
  { const off = await prisma.timeOff.create({ data: { entity_type: 'staff', entity_id: therapist.id, date: new Date(DAY), description: 'Family emergency' } });
    const d4 = await (await call(`/public/link/${t}?date=${DAY}`)).json();
    await prisma.timeOff.delete({ where: { id: off.id } });
    assert.deepEqual([d4.items.length, d4.away], [1, ['Not in all day · Family emergency']], JSON.stringify(d4.away)); }
  // A day off says so rather than "Nothing booked" (#424).
  await prisma.timeOff.create({ data: { entity_type: 'staff', entity_id: therapist.id, date: new Date('2030-03-14'), description: 'Family wedding' } });
  assert.equal((await (await call(`/public/link/${t}?date=2030-03-14`)).json()).off, 'Family wedding', 'the link does not say the day is off');

  assert.equal((await call(`/public/link/${t}/appointments/${mineA.id}`, { checklist: { 'Oil warmed': true, 'Invented': true }, vitals: { bp: '130/85', weight: '70' }, room_ready: true })).status, 200);
  const rec = (await prisma.appointment.findUnique({ where: { id: mineA.id } }))!.record as Record<string, any>;
  assert.deepEqual(rec.checklist, { 'Oil warmed': true }, 'only the therapy\'s own checklist is kept');
  assert.deepEqual(rec.vitals, { bp: '130/85' }, 'only the therapy\'s own vitals are kept');
  assert.equal(rec.room_ready, true);
  // Done (#522): the centre's clock when it was ticked, gone when unticked, never from a patient.
  const early = await call(`/public/link/${t}/appointments/${mineA.id}`, { done: true });
  assert.deepEqual([early.status, (await early.json()).error], [409, 'This treatment is on Wed 13 Mar. Done can be ticked that day.'], 'not for a day still to come');
  await prisma.appointment.update({ where: { id: mineA.id }, data: { scheduled_date: new Date('2020-03-11') } });
  assert.equal((await call(`/public/link/${t}/appointments/${mineA.id}`, { checklist: { 'Oil warmed': false } })).status, 200);
  const empty = await call(`/public/link/${t}/appointments/${mineA.id}`, { done: true });
  assert.deepEqual([empty.status, (await empty.json()).error], [409, 'First tick "Oil warmed".'], 'nor while a required box is empty');
  assert.equal((await call(`/public/link/${t}/appointments/${mineA.id}`, { checklist: { 'Oil warmed': true }, done: true })).status, 200);
  // A reading that cannot be is refused, an unusual one only until they say it is right.
  for (const [bp, sure, want] of [['13080', true, 400], ['900/20', true, 400], ['85/50', undefined, 400], ['85/50', true, 200], ['130 85', undefined, 200]] as const)
    assert.equal((await call(`/public/link/${t}/appointments/${mineA.id}`, { vitals: { bp }, ...(sure ? { sure } : {}) })).status, want, `BP ${bp}`);
  assert.equal(((await prisma.appointment.findUnique({ where: { id: mineA.id } }))!.record as Record<string, any>).vitals.bp, '130/85', 'tidied');
  await prisma.appointment.update({ where: { id: mineA.id }, data: { scheduled_date: new Date(DAY) } });
  const doneAt = ((await prisma.appointment.findUnique({ where: { id: mineA.id } }))!.record as Record<string, any>).done;
  assert.match(doneAt, /^\d\d:\d\d$/, 'done keeps the time');
  assert.equal((await (await call(`/public/link/${t}?date=${DAY}`)).json()).items.find((i: { id: string }) => i.id === mineA.id).done, doneAt, 'and the link reads it back');
  assert.equal((await call(`/public/link/${t}/appointments/${mineA.id}`, { done: false })).status, 200);
  assert.equal(((await prisma.appointment.findUnique({ where: { id: mineA.id } }))!.record as Record<string, any>).done, undefined, 'unticking clears it');
  assert.equal((await call(`/public/link/${t}/appointments/${theirs.id}`, { room_ready: true })).status, 404, 'not someone else\'s treatment');
  assert.equal((await call(`/public/link/${t}/appointments/${mineA.id}`, { note: 'x' })).status, 403, 'only a doctor writes the note');
  assert.equal((await call(`/public/link/${t}/issues`, { kind: 'room', appointment_id: mineA.id, note: 'Steam not working' })).status, 201);
  assert.equal((await call(`/public/link/${t}/issues`, { kind: 'sos', appointment_id: mineA.id })).status, 201);
  assert.equal((await call(`/public/link/${t}/issues`, { kind: 'missing', appointment_id: mineA.id, note: 'Ksheerabala oil finished' })).status, 201);
  assert.equal((await call(`/public/link/${t}/issues`, { kind: 'unwell', appointment_id: mineA.id })).status, 201);

  const d = await issue('staff', doctor.id);
  assert.equal((await call(`/public/link/${d}/appointments/${visit.id}`, { note: 'Continue for a week' })).status, 200);
  assert.equal((await prisma.appointment.findUnique({ where: { id: visit.id } }))!.notes, 'Continue for a week', 'the doctor\'s note is the consultation\'s note');

  const p = await issue('patients', patient.id);
  const own = await (await call(`/public/link/${p}?date=${DAY}`)).json();
  assert.equal(own.items.length, 3, 'a resident sees their whole day');
  assert.match(own.now, /^\d\d:\d\d$/, 'the page is told the centre\'s time (#529)');
  assert.equal(own.items[0].checklist, undefined, 'and nothing the staff record');
  assert.equal((await call(`/public/link/${p}/appointments/${mineA.id}`, { feedback: 'down', feedback_note: 'Too hot' })).status, 200);
  assert.ok((await call(`/public/link/${p}/appointments/${mineA.id}`, { room_ready: true })).status >= 400, 'a resident cannot record for staff');
  assert.equal((await call(`/public/link/${p}/issues`, { kind: 'sos' })).status, 403);
  // Their own details before arriving (#489): read and saved on their link; never from a staff link, never an unknown field.
  assert.equal(own.details.country, null);
  const putDetails = (tok: string, body: unknown) => fetch(`${API}/public/link/${tok}/details`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await putDetails(p, { country: 'Germany', id_number: 'C01X00T47', date_of_birth: '1980-02-01' })).status, 200);
  const saved = await prisma.patient.findUniqueOrThrow({ where: { id: patient.id } });
  assert.deepEqual([saved.country, saved.id_number, saved.date_of_birth?.toISOString().slice(0, 10)], ['Germany', 'C01X00T47', '1980-02-01']);
  // The Log says a guest filled their details in, by whom and which fields, never the values (#499).
  const entry = ((await (await call('/log', undefined, admin)).json()).entries as { text: string; who: string }[]).find((e) => /filled in their own details/.test(e.text));
  assert.ok(entry && entry.who === 'the guest' && /country/.test(entry.text) && !/Germany|C01X00T47/.test(entry.text), `the Log: ${JSON.stringify(entry)}`);
  // A foreign guest's visa goes to the card, where Form C reads it (#576).
  assert.equal((await putDetails(p, { visa_number: 'V123456', visa_valid_until: '2030-03-01' })).status, 200);
  const visa = await prisma.patient.findUniqueOrThrow({ where: { id: patient.id } });
  assert.deepEqual([visa.visa_number, visa.visa_valid_until], ['V123456', '2030-03-01']);
  assert.equal((await putDetails(p, { visa_valid_until: '01/03/2030' })).status >= 400, true, 'a visa date must be yyyy-mm-dd');
  assert.equal((await putDetails(t, { country: 'X' })).status, 403, 'a therapist link cannot write a patient');
  assert.ok((await putDetails(p, { name: 'Someone else' })).status >= 400, 'a link cannot change the name');

  // The admin reads both on the day, as notes: the room issue and the 👎.
  const check = await (await call(`/day-check?date=${DAY}`, undefined, admin)).json();
  const kinds = check.problems.filter((p: { problem_class: string }) => p.problem_class === 'worth_knowing').map((p: { id: string; what: string }) => `${p.id.split(':')[0]} ${p.what}`);
  assert.ok(kinds.includes('ISSUE Room not usable · Steam not working'), `the issue is on the day: ${kinds}`);
  assert.ok(kinds.includes('FEEDBACK 👎 Too hot'), 'and the 👎 with its note');
  // An SOS is a note that counts (#521), and so are a missing supply and an unwell guest (#978):
  // the pill and the Day section read `urgent`, a room issue does not.
  const flagged = check.problems.filter((p: { urgent?: boolean }) => p.urgent).map((p: { what: string }) => p.what);
  assert.deepEqual(flagged, ['SOS: needs help now', 'Something is missing · Ksheerabala oil finished', 'Guest unwell'], 'the SOS, the missing supply and the unwell guest count');
  // Only the SOS is red (#1012).
  assert.deepEqual(check.problems.filter((p: { sos?: boolean }) => p.sos).map((p: { what: string }) => p.what), ['SOS: needs help now'], 'only the SOS is red');

  assert.equal(await shared('staff', therapist.id), t, 'sharing again sends the same link');
  const t2 = await issue('staff', therapist.id);
  assert.equal((await call(`/public/link/${t}?date=${DAY}`)).status, 404, 'a reissued link stops the old one');
  assert.equal((await call(`/public/link/${t2}?date=${DAY}`)).status, 200);
  // The round (#423): a patient in house with no review in the last week is due;
  // the plan written from the link is theirs. Built around the centre's today,
  // whatever day that is, so it never depends on the clock.
  const today = own.today as string;
  const dayMs = 86400000;
  const iso = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * dayMs);
  const stay = await prisma.patientStay.create({ data: { patient_id: guest.id, start_date: iso(-10), end_date: iso(10), duration_days: 21 } });
  const seen = await prisma.appointment.create({ data: { patient_id: guest.id, therapy_id: consult.id, staff_id: doctor.id, scheduled_date: iso(-9), start_time: '09:00', duration_minutes: 20, session_number: 1, total_sessions: 1, status: 'completed', assignment_type: 'manual', notes: 'Start Abhyanga daily' } });
  extra.push(seen.id); stays.push(stay.id);
  // In house with no diet plan: the link names the usual food the kitchen gives them (#764).
  assert.deepEqual((await (await call(`/public/link/${await issue('patients', guest.id)}`)).json()).meals, [{ meal: 'All meals', text: "The centre's usual food" }]);
  // Their own details are asked while a stay is here or coming, not on the leaving day or after (#549).
  const left = await prisma.patient.create({ data: { name: `Gone ${tag}`, gender: 'male' } }); leavers.push(left.id);
  const leftStay = await prisma.patientStay.create({ data: { patient_id: left.id, start_date: iso(-5), end_date: iso(0), duration_days: 6 } }); stays.push(leftStay.id);
  const leftTok = await issue('patients', left.id);
  assert.equal((await (await call(`/public/link/${leftTok}`)).json()).details, undefined, 'nothing is asked on the leaving day');
  assert.ok((await (await call(`/public/link/${p}`)).json()).details, 'still asked while a stay is ahead');
  const round = await (await call(`/public/link/${d}/round`)).json();
  const row = round.find((r: { patient_id: string }) => r.patient_id === guest.id);
  assert.ok(row, 'a patient with no review in the last week is on the round');
  // What the doctor decides the week from (#530): the last readings, the week's treatments by therapy, the diet.
  assert.deepEqual(row.facts, { about: [], readings: [], treatments: '', diet: null, meals: [] }, 'nothing yet: the fields are there and empty');
  const weekAgo = await prisma.appointment.create({ data: { patient_id: guest.id, therapy_id: therapy.id, staff_id: therapist.id, scheduled_date: iso(-2), start_time: '10:00', duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'completed', assignment_type: 'manual', record: { vitals: { bp: '124/82' } } } });
  extra.push(weekAgo.id);
  const again = (await (await call(`/public/link/${d}/round`)).json()).find((r: { patient_id: string }) => r.patient_id === guest.id);
  assert.equal(again.facts.treatments, therapy.name, 'one treatment this week');
  assert.match(again.facts.readings[0], /^BP 124\/82 on \w{3} \d{1,2} \w{3}$/, 'the reading the therapist recorded');
  assert.equal(row.day, 11); assert.equal(row.booked, null); assert.equal(row.last.note, 'Start Abhyanga daily');
  const put = (token: string, id: string) => fetch(`${API}/public/link/${token}/round/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan: 'Shirodhara alternate days', was: null }) });
  assert.equal((await put(d, guest.id)).status, 200);
  assert.equal((await prisma.patient.findUnique({ where: { id: guest.id } }))!.doctor_plan, 'Shirodhara alternate days', 'the plan is the patient\'s, as the card reads it');
  assert.equal((await put(t2, guest.id)).status, 403, 'only a doctor writes the plan');
  assert.equal((await put(d, patient.id)).status, 404, 'only for a patient in house');
  assert.equal((await call(`/public/link/${t2}/round`)).status, 403, 'only a doctor sees the round');
  // Everyone in house, reviews due first; one tap per patient, with the doctor's name and time (#1436).
  const see = (token: string, id: string, body: unknown) => fetch(`${API}/public/link/${token}/round/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const rowOf = async (id: string) => { const l = await (await call(`/public/link/${d}/round`)).json() as { patient_id: string; due: boolean; seen: { by: string; at: string; changed: boolean; mine: boolean } | null }[]; return { row: l.find((r) => r.patient_id === id), list: l }; };
  const needs = async () => ((await (await call(`/attention?date=${today}`, undefined, admin)).json()).items as { rule: string; patient_id?: string; what: string; action?: string; by?: string }[]).filter((i) => i.rule === 'round_plan' && i.patient_id === guest.id);
  const mk = async (name: string, to: number, companion = false) => { const x = await prisma.patient.create({ data: { name: `${name} ${tag}`, gender: 'female' } }); leavers.push(x.id); stays.push((await prisma.patientStay.create({ data: { patient_id: x.id, start_date: iso(-1), end_date: iso(to), duration_days: to + 2, companion } })).id); return x.id; };
  const [calm, goes, carer] = [await mk('Calm', 8), await mk('Goes', 0), await mk('Carer', 8, true)];
  const calmReview = await prisma.appointment.create({ data: { patient_id: calm, therapy_id: consult.id, staff_id: doctor.id, scheduled_date: iso(-1), start_time: '09:20', duration_minutes: 20, session_number: 1, total_sessions: 1, status: 'completed', assignment_type: 'manual' } });
  extra.push(calmReview.id);
  const { row: calmRow, list: all } = await rowOf(calm);
  assert.deepEqual([calmRow?.due, calmRow?.seen], [false, null], 'a patient with no review due is on the round too');
  assert.ok(all.findIndex((r) => r.patient_id === guest.id) < all.findIndex((r) => r.patient_id === calm), 'reviews due come first');
  assert.ok(!all.some((r) => r.patient_id === goes || r.patient_id === carer), 'not one leaving today, nor a companion');
  const refused = async (label: string) => assert.equal(await prisma.auditLog.count({ where: { action: 'round', entity_id: { in: [patient.id, goes, carer, calm] } } }), 0, label);
  assert.equal((await see(t2, calm, { seen: true })).status, 403, 'a therapist link records no visit');
  assert.equal((await see(p, calm, { seen: true })).status, 403, 'nor a patient link');
  for (const id of [patient.id, goes, carer]) assert.equal((await see(d, id, { seen: true })).status, 404, 'only a patient in house');
  assert.equal((await see(d, calm, { seen: true, plan: 'x' })).status, 400, 'one or the other');
  await refused('and nothing was written');
  const tap = await (await see(d, calm, { seen: true })).json();
  assert.deepEqual([tap.seen.by, tap.seen.changed, tap.seen.mine], [doctor.name, false, true]);
  assert.match(tap.seen.at, /^\d\d:\d\d$/, 'the centre\'s time');
  assert.equal((await see(d, calm, { seen: true })).status, 200, 'a tap sent twice');
  assert.equal(await prisma.auditLog.count({ where: { action: 'round', entity_id: calm } }), 1, 'is one visit');
  assert.equal((await see(d, calm, { seen: false })).status, 200);
  assert.equal((await rowOf(calm)).row?.seen, null, 'Undo takes it back');
  assert.equal((await see(d, calm, { seen: false })).status, 404, 'nothing left to undo');
  // A changed plan is one thing for the admin, booked by the admin; Undo puts the plan back.
  const told = await needs();
  assert.deepEqual([told.length, told[0]?.by, told[0]?.action, told[0]?.what], [1, doctor.name, 'week', `${doctor.name} changed the plan: “Shirodhara alternate days”`]);
  const logged = ((await (await call('/log', undefined, admin)).json()).entries as { text: string; who: string }[]).find((e) => e.text === `${doctor.name} changed ${guest.name}'s plan on the round`);
  assert.equal(logged?.who, 'the doctor', 'the Log says who changed the plan');
  assert.equal((await see(d, guest.id, { plan: 'Kati Vasti for 5 days', was: 'Shirodhara alternate days' })).status, 200);
  assert.equal((await see(d, guest.id, { seen: false })).status, 200);
  assert.equal((await prisma.patient.findUniqueOrThrow({ where: { id: guest.id } })).doctor_plan, 'Shirodhara alternate days', 'Undo restores the plan before it');
  await prisma.patient.update({ where: { id: guest.id }, data: { doctor_plan: 'Changed at the desk' } });
  assert.equal((await see(d, guest.id, { seen: false })).status, 409, 'never over what the desk wrote since');
  // A guest said to be unwell (#1474): red on the admin's screen until marked seen, and first on the round
  // until a doctor has looked, whatever the admin did and even after an earlier "Seen, no change" today.
  {
    const alerts = async () => (await (await call('/link-alerts', undefined, admin)).json()) as { id: string; kind: string; by: string; guest: string | null; room: string | null; treatment: string | null; at: string }[];
    const sickRow = async () => ((await (await call(`/public/link/${d}/round`)).json()) as { patient_id: string; unwell: { by: string; at: string } | null }[]);
    const room = await prisma.therapyRoom.create({ data: { name: `Shiva ${tag}`, amenities: [], weekly_schedule: {} } });
    const now = await prisma.appointment.create({ data: { patient_id: calm, therapy_id: therapy.id, staff_id: therapist.id, room_id: room.id, scheduled_date: iso(0), start_time: '00:00', duration_minutes: 1439, session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
    extra.push(now.id);
    assert.equal((await see(d, calm, { seen: true })).status, 200);
    try {
      assert.equal((await call('/link-alerts')).status, 401, 'the alerts need a sign-in');
      assert.equal((await call(`/public/link/${t2}/issues`, { kind: 'unwell', appointment_id: now.id })).status, 201);
      const sick = (await alerts()).find((a) => a.guest === `Calm ${tag}`);
      assert.ok(sick && sick.kind === 'unwell' && sick.by === therapist.name && sick.room === room.name && /^\d\d:\d\d$/.test(sick.at), `who, which guest, which room, since when: ${JSON.stringify(await alerts())}`);
      // An SOS with no treatment named takes the one being given now.
      assert.equal((await call(`/public/link/${t2}/issues`, { kind: 'sos' })).status, 201);
      const sos = (await alerts()).find((a) => a.kind === 'sos' && a.by === therapist.name && a.room === room.name);
      assert.ok(sos && (sos as { likely?: boolean }).likely, 'an SOS says the probable room');
      // A centre in use may have another unwell guest above this one, never a well one.
      const above = async () => { const all = await sickRow(); return all.slice(0, all.findIndex((r) => r.patient_id === calm) + 1); };
      assert.ok((await above()).length && (await above()).every((r) => r.unwell), 'first on the round, though seen earlier today');
      assert.equal((await above()).pop()?.unwell?.by, therapist.name, 'with who said so');
      assert.equal((await call(`/link-issues/${sick!.id}/seen`, {}, admin)).status, 200);
      assert.ok(!(await alerts()).some((a) => a.id === sick!.id), 'marked seen, it leaves the admin\'s screen');
      // No day is asked for: once the centre has closed the link opens on tomorrow, and what was raised today must still be there.
      const said = (await (await call(`/public/link/${t2}`)).json()).said as { kind: string; seen: boolean }[];
      assert.ok(said.some((s) => s.kind === 'unwell' && s.seen) && said.some((s) => s.kind === 'sos' && !s.seen), 'and the therapist\'s page says which was seen');
      assert.ok((await above()).pop()?.unwell, 'the doctor still has to look');
      // After closing the link opens on tomorrow, but not for a doctor with someone unwell still to see.
      const shuts = (await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } })).closing_time;
      await prisma.settings.update({ where: { id: 'singleton' }, data: { closing_time: '00:00' } });
      try {
        const opensOn = async (link: string) => ((await (await call(`/public/link/${link}`)).json()) as { date: string }).date;
        assert.equal(await opensOn(d), today, 'the round is where the doctor is needed');
        assert.notEqual(await opensOn(t2), today, 'a therapist\'s day is over');
      } finally { await prisma.settings.update({ where: { id: 'singleton' }, data: { closing_time: shuts } }); }
      assert.equal((await see(d, calm, { seen: true })).status, 200);
      assert.equal((await sickRow()).find((r) => r.patient_id === calm)?.unwell, null, 'then it is an ordinary row again');
      // An unusual reading a therapist confirms is told the same way, and does not hide an unwell report; corrected, it goes.
      const bp = async (v: string, sure?: boolean) => assert.equal((await call(`/public/link/${t2}/appointments/${now.id}`, { vitals: { bp: v }, ...(sure ? { sure } : {}) })).status, 200);
      const told = async () => (await sickRow()).find((r) => r.patient_id === calm)?.unwell as { kind: string; note: string; also: { note: string }[] } | null;
      const reading = async () => (await alerts()).filter((x) => x.guest === `Calm ${tag}` && x.kind === 'reading') as { note?: string; room: string | null }[];
      await bp('85/50', true); await bp('85/50', true);
      assert.deepEqual((await reading()).map((x) => [x.note, x.room]), [['BP 85/50', room.name]], 'once on the admin\'s day, with the room');
      assert.deepEqual([(await told())?.kind, (await told())?.note], ['reading', 'BP 85/50'], 'and on the round, though seen earlier today');
      assert.equal((await call(`/public/link/${t2}/issues`, { kind: 'unwell', appointment_id: now.id })).status, 201);
      assert.deepEqual([(await told())?.kind, (await told())?.also.map((x) => x.note)], ['unwell', ['BP 85/50']], 'both are said');
      // Handover: whoever treats them later that day is told; a therapist who does not, and the guest, are not.
      const later = await prisma.appointment.create({ data: { patient_id: calm, therapy_id: therapy.id, staff_id: other.id, scheduled_date: iso(0), start_time: '23:59', duration_minutes: 1, session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
      extra.push(later.id);
      const third = await prisma.staff.create({ data: { name: `Nita ${tag}`, gender: 'female', specializations: [therapy.id], weekly_schedule: {} } });
      try {
        const pageOf = async (kind: 'staff' | 'patients', id: string) => (await (await call(`/public/link/${await shared(kind, id)}?date=${today}`)).text());
        const theirPage = JSON.parse(await pageOf('staff', other.id)) as { items: { id: string; told: { kind: string; by: string; note: string | null }[] }[] };
        assert.deepEqual(theirPage.items.find((i) => i.id === later.id)?.told.map((u) => [u.kind, u.by]), [['unwell', therapist.name], ['reading', therapist.name]], 'the second therapist is told');
        assert.ok(!(await pageOf('staff', third.id)).includes('BP 85/50'), 'not one who is not treating them');
        assert.ok(!(await pageOf('patients', calm)).includes('BP 85/50'), 'never the guest');
      } finally {
        await prisma.appointment.delete({ where: { id: later.id } });
        await prisma.staff.delete({ where: { id: third.id } });
      }
      await bp('118/76');
      assert.deepEqual([(await reading()).length, (await told())?.also.length], [0, 0], 'a corrected reading is no longer told');
    } finally {
      await prisma.appointment.delete({ where: { id: now.id } });
      await prisma.therapyRoom.delete({ where: { id: room.id } });
    }
  }
  // The desk or another doctor wrote since the round was opened: refused, the newer plan returned, nothing written.
  const visitsKept = () => prisma.auditLog.count({ where: { action: 'round', entity_id: guest.id } });
  const kept = await visitsKept();
  const late = await see(d, guest.id, { plan: 'Typed on an old screen', was: 'Shirodhara alternate days' });
  assert.deepEqual([late.status, (await late.json()).plan], [409, 'Changed at the desk'], 'a save from an old screen is refused, with the newer plan');
  assert.deepEqual([(await prisma.patient.findUniqueOrThrow({ where: { id: guest.id } })).doctor_plan, await visitsKept()], ['Changed at the desk', kept], 'and changes nothing');
  assert.equal((await see(d, guest.id, { plan: 'No start named' })).status, 400, 'the text it started from is always sent');
  assert.equal((await needs()).length, 1, 'still waiting for the admin');
  extra.push((await prisma.appointment.create({ data: { patient_id: guest.id, therapy_id: therapy.id, staff_id: therapist.id, scheduled_date: iso(2), start_time: '10:00', duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } })).id);
  assert.equal((await needs()).length, 0, 'a treatment booked since clears it');
  // A review offers words, never a booking (#1436): the week just given, and the centre's own standard plans that can be given.
  const savedStarters = (await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } })).starter_courses;
  const steam = await prisma.therapy.create({ data: { name: `Steam ${tag}`, required_amenities: [`none_${tag}`], duration_minutes: 30 } });
  const oil = await prisma.therapy.create({ data: { name: `Oil ${tag}`, required_amenities: [], duration_minutes: 30 } });
  try {
    await prisma.staff.update({ where: { id: therapist.id }, data: { specializations: [therapy.id, oil.id] } });
    const line = (therapy_id: string, sessions: number) => ({ therapy_id, sessions });
    await prisma.settings.update({ where: { id: 'singleton' }, data: { starter_courses: [
      { name: 'Rest', days: 7, diet_template_id: null, lines: [line(therapy.id, 7), line(oil.id, 3)] }, { name: 'Rest', days: 28, diet_template_id: null, lines: [line(therapy.id, 28)] },
      { name: 'Steam', days: 7, diet_template_id: null, lines: [line(steam.id, 7)] }, { name: 'Oil only', days: 7, diet_template_id: null, lines: [line(oil.id, 7)] }] } });
    const due = await mk('Due', 9);
    await prisma.patient.update({ where: { id: due }, data: { treatment_limits: { not_for: [{ therapy_id: oil.id, why: 'Fever' }] } } });
    const dueReview = await prisma.appointment.create({ data: { patient_id: due, therapy_id: consult.id, staff_id: doctor.id, scheduled_date: iso(0), start_time: '09:40', duration_minutes: 20, session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
    const gave = await prisma.appointment.create({ data: { patient_id: due, therapy_id: therapy.id, staff_id: therapist.id, scheduled_date: iso(-1), start_time: '11:00', duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'completed', assignment_type: 'manual' } });
    extra.push(dueReview.id, gave.id);
    const offer = async (id: string) => (await rowOf(id)).row as unknown as { choices: { same: string | null; plans: { name: string; text: string }[]; example: boolean } | null; booked_plan: { on: string; text: string } | null };
    const { choices } = await offer(due);
    assert.deepEqual(choices!.plans.map((c) => c.name), ['Rest, 7 days'], 'not one with no room for it, one the doctor ruled out, or one longer than the stay');
    assert.match(choices!.plans[0].text, new RegExp(`^From \\w{3} \\d+ \\w{3}: Rest, 7 days\\. ${therapy.name} ×7\\.$`), 'without the therapy ruled out for them');
    assert.match(choices!.same!, new RegExp(`: same again\\. ${therapy.name} ×1\\.$`));
    assert.equal(choices!.example, false, 'the centre\'s own');
    assert.equal((await offer(calm)).choices, null, 'offered on a review, not to everyone');
    const countOf = () => prisma.appointment.count({ where: { patient_id: due } });
    const had = await countOf();
    assert.equal((await see(d, due, { plan: choices!.plans[0].text, was: null })).status, 200);
    assert.equal(await countOf(), had, 'choosing books nothing');
    // What the desk books from paper is marked until a doctor has seen the patient since.
    assert.equal((await offer(due)).booked_plan, null);
    const paper = await (await call(`/patients/${due}/next-week`, { date: today, days: 7, review: false, lines: [{ from_therapy_id: therapy.id, therapy_id: therapy.id, sessions: 2 }], prescriber_id: doctor.id }, admin)).json();
    const marked = (await offer(due)).booked_plan;
    assert.ok(marked?.on === today && marked.text.startsWith('Booked plan: ') && marked.text.includes(`Prescribed by ${doctor.name}`), JSON.stringify([paper, marked]));
    assert.equal((await see(d, due, { seen: true })).status, 200, 'seen again after it, though seen already today');
    assert.equal((await offer(due)).booked_plan, null, 'and the mark goes');
    assert.equal((await see(d, due, { seen: false })).status, 200);
    assert.ok((await offer(due)).booked_plan, 'Undo brings it back');
    assert.equal((await rowOf(due)).row?.seen?.changed, true, 'and keeps the visit before it');
    assert.equal((await call(`/patients/${due}/next-week/undo`, { undo_id: paper.undo_id }, admin)).status, 200);
    assert.equal((await offer(due)).booked_plan, null, 'a booking undone is not marked');
    await prisma.appointment.deleteMany({ where: { patient_id: due } });
    await prisma.auditLog.deleteMany({ where: { entity_id: due } });
  } finally {
    await prisma.settings.update({ where: { id: 'singleton' }, data: { starter_courses: savedStarters ?? Prisma.DbNull } });
    await prisma.therapy.deleteMany({ where: { id: { in: [steam.id, oil.id] } } });
  }
  // A guest not here yet opens on their first day and is told when it is (#498).
  const later = await prisma.patientStay.create({ data: { patient_id: patient.id, start_date: iso(5), end_date: iso(9), duration_days: 5 } });
  stays.push(later.id);
  const first = iso(5).toISOString().slice(0, 10);
  const opened = await (await call(`/public/link/${p}`)).json();
  assert.deepEqual([opened.date, opened.arrives], [first, first], 'opens on the first day of the stay they are waiting for');
  assert.equal(opened.leaves, iso(9).toISOString().slice(0, 10), 'and when they leave');
  // What the centre wrote around a treatment is on a treatment day, and only then.
  await prisma.patient.update({ where: { id: patient.id }, data: { before_treatment: 'Nothing heavy for two hours', after_treatment: 'Warm water' } });
  assert.equal((await (await call(`/public/link/${p}?date=${first}`)).json()).advice, null, 'no treatment that day');
  const firstVisit = await prisma.appointment.create({ data: { patient_id: patient.id, therapy_id: therapy.id, staff_id: therapist.id, scheduled_date: iso(5), start_time: '10:00', duration_minutes: 60, session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
  extra.push(firstVisit.id);
  assert.deepEqual((await (await call(`/public/link/${p}?date=${first}`)).json()).advice, { before: 'Nothing heavy for two hours', after: 'Warm water' });
  // The centre's own sentence stands in where nothing was written for them.
  const centreSays = await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' }, select: { before_treatment: true } });
  await prisma.settings.update({ where: { id: 'singleton' }, data: { before_treatment: 'Loose clothes' } });
  await prisma.patient.update({ where: { id: patient.id }, data: { before_treatment: null } });
  assert.equal((await (await call(`/public/link/${p}?date=${first}`)).json()).advice.before, 'Loose clothes');
  await prisma.settings.update({ where: { id: 'singleton' }, data: centreSays });
  assert.equal((await (await call(`/public/link/${p}?date=${today}`)).json()).date, today, 'a day they ask for is still that day');
  assert.equal((await (await call(`/public/link/${t2}`)).json()).arrives, null, 'staff are not told about stays');
  // A guest in house has a number to ring and is told when they go; the first number of the letterhead, read from free text.
  const inHouse = await prisma.patient.create({ data: { name: `Here ${tag}`, gender: 'female' } });
  const now = await prisma.patientStay.create({ data: { patient_id: inHouse.id, start_date: iso(0), end_date: iso(1), duration_days: 2 } });
  const printed = (await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } })).letterhead;
  try {
    const token = (await (await call(`/patients/${inHouse.id}/link`, {}, admin)).json()).token;
    for (const [typed, rung] of [['05966 123456 / 98765 43210', '05966 123456'], ['ask at the desk', null], ['', null]] as const) {
      await prisma.settings.update({ where: { id: 'singleton' }, data: { letterhead: { phones: typed } } });
      const seen = await (await call(`/public/link/${token}`)).json();
      assert.deepEqual([seen.phone, seen.leaving], [rung, iso(1).toISOString().slice(0, 10)], typed);
    }
  } finally {
    await prisma.settings.update({ where: { id: 'singleton' }, data: { letterhead: printed ?? Prisma.DbNull } });
    await prisma.patientStay.delete({ where: { id: now.id } });
    await prisma.patient.delete({ where: { id: inHouse.id } });
  }
  // After closing the link opens on tomorrow (#662); a closing time of 00:00 is always past, whatever the hour of the run.
  const closing = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))!.closing_time;
  await prisma.settings.update({ where: { id: 'singleton' }, data: { closing_time: '00:00' } });
  try {
    assert.equal((await (await call(`/public/link/${t2}`)).json()).date, iso(1).toISOString().slice(0, 10), 'after closing a therapist\'s link opens on tomorrow');
  } finally { await prisma.settings.update({ where: { id: 'singleton' }, data: { closing_time: closing } }); }
  // One question on the leaving day (#509): asked once, kept on the stay, read by the admin as information.
  const leaver = await prisma.patient.create({ data: { name: `${tag} Leaver`, gender: 'female' } });
  leavers.push(leaver.id);
  stays.push((await prisma.patientStay.create({ data: { patient_id: leaver.id, start_date: iso(-3), end_date: iso(0), duration_days: 4 } })).id);
  const lt = await issue('patients', leaver.id);
  assert.equal((await (await call(`/public/link/${lt}`)).json()).feedback.given, null, 'asked on the leaving day');
  assert.equal((await (await call(`/public/link/${p}?date=${today}`)).json()).feedback, null, 'not asked of a guest who has not left');
  const answer = (tok: string, body: unknown) => fetch(`${API}/public/link/${tok}/feedback`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await answer(lt, { rating: 'wonderful' })).status, 400, 'three answers only');
  assert.equal((await answer(t2, { rating: 'good' })).status, 403, 'staff do not answer');
  assert.equal((await answer(lt, { rating: 'fine', note: 'Lovely food' })).status, 200);
  const given = (await (await call(`/public/link/${lt}`)).json()).feedback.given;
  assert.deepEqual([given.rating, given.note], ['fine', 'Lovely food'], 'kept, and the link then says thank you');
  const info = ((await (await call(`/attention?date=${today}`, undefined, admin)).json()).items as { who: string; rule: string; kind: string; what: string }[]).find((i) => i.who === leaver.name && i.rule === 'feedback');
  assert.ok(info && info.kind === 'information' && /Stay was fine: “Lovely food”/.test(info.what), `What needs you says it: ${JSON.stringify(info)}`);
  // A guest's link stops 30 days after their last stay (#827); a new stay brings a fresh one.
  const lapsed = await prisma.patient.create({ data: { name: `Lapsed ${tag}`, gender: 'female' } }); leavers.push(lapsed.id);
  stays.push((await prisma.patientStay.create({ data: { patient_id: lapsed.id, start_date: iso(-40), end_date: iso(-31), duration_days: 10 } })).id);
  const oldTok = await issue('patients', lapsed.id);
  assert.equal((await call(`/public/link/${oldTok}`)).status, 404, '31 days after the stay, the link is gone');
  await prisma.patientStay.update({ where: { id: stays[stays.length - 1] }, data: { end_date: iso(-30) } });
  assert.equal((await call(`/public/link/${oldTok}`)).status, 200, '30 days after, it still opens');
  await prisma.patientStay.update({ where: { id: stays[stays.length - 1] }, data: { end_date: iso(-31) } });
  const back = await (await call(`/patients/${lapsed.id}/stays`, { start_date: iso(2).toISOString().slice(0, 10), end_date: iso(5).toISOString().slice(0, 10) }, admin)).json(); stays.push(back.id);
  assert.equal((await call(`/public/link/${oldTok}`)).status, 404, 'the old link stays dead when they come back');
  const fresh = await shared('patients', lapsed.id);
  assert.ok(fresh !== oldTok && (await call(`/public/link/${fresh}`)).status === 200, 'Send link gives the returning guest a new one');
  console.log('links: ok');
} finally {
  await prisma.timeOff.deleteMany({ where: { entity_type: 'staff', entity_id: therapist.id } });
  await prisma.linkIssue.deleteMany({ where: { staff_id: { in: [therapist.id, doctor.id] } } });
  await prisma.appointment.deleteMany({ where: { id: { in: [mineA.id, theirs.id, visit.id, ...extra] } } });
  await prisma.patientStay.deleteMany({ where: { id: { in: stays } } });
  await prisma.auditLog.deleteMany({ where: { admin_id: 'guest', entity_id: patient.id } });
  await prisma.auditLog.deleteMany({ where: { admin_id: doctor.id } });
  await prisma.patient.deleteMany({ where: { id: { in: [patient.id, guest.id, ...leavers] } } });
  await prisma.staff.deleteMany({ where: { id: { in: [therapist.id, other.id, doctor.id] } } });
  await prisma.therapy.deleteMany({ where: { id: { in: [therapy.id, consult.id] } } });
  await prisma.$disconnect();
}
