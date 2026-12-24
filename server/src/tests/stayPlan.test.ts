/**
 * A plan for the whole stay (#1428): 14 and 28 days from one tap, a review every
 * seventh day, closed and rest days skipped and named, nothing on the leaving day,
 * a day with no free time refused until the admin says to book without it.
 *
 * Its own five weeks in 2030, tidied afterwards. Needs a running server: API_BASE.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { requireDemoData } from './demoGuard.js';
import { block } from '../cardChoices.js';

const API_BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;
const TAG = 'Stayplan';
const REVIEW = '2030-06-05';
const allWeek = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { start: '09:00', end: '18:00' }]));
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const day = (n: number) => new Date(Date.parse(`${REVIEW}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const upTo = (n: number) => Array.from({ length: n }, (_, i) => day(i + 1));

async function tidy(prisma: PrismaClient) {
  const patients = (await prisma.patient.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  await prisma.appointment.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.auditLog.deleteMany({ where: { action: 'round', entity_id: { in: patients } } });
  await prisma.dietPlanSegment.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.patientStay.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.patient.deleteMany({ where: { id: { in: patients } } });
  await prisma.timeOff.deleteMany({ where: { description: { startsWith: TAG } } });
  await prisma.staff.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.therapyRoom.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.therapy.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function main() {
  // A course is days in a row: 7 and 7 in 14 days follow each other, and so do 10 and 4.
  const load = Array.from({ length: 14 }, () => 0);
  block(14, load);
  assert.deepEqual([block(7, load), block(7, load)], [[0, 1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12, 13]]);
  assert.deepEqual(load, load.map(() => 2), 'a daily therapy and two of 7 make two a day, every day');
  const weight = Array.from({ length: 14 }, () => 0);
  block(14, weight); block(10, weight); block(4, weight);
  assert.equal(Math.max(...weight), 2, 'a 14, 10 and 4 plan never has three on one day');
  assert.deepEqual(block(3, [0, 0, 0, 0, 0, 0, 0]), [0, 1, 2]);
  assert.deepEqual(block(9, [1, 1, 1]), [0, 1, 2], 'never more than the days there are');

  const prisma = new PrismaClient();
  try {
    await requireDemoData(prisma);
    await tidy(prisma);
    const { token } = await (await fetch(`${API_BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
    const raw = (method: string, path: string, body?: unknown) => fetch(`${API_BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const call = async (method: string, path: string, body?: unknown) => { const res = await raw(method, path, body); assert.ok(res.ok, `${method} ${path}: ${res.status} ${await res.clone().text()}`); return res.json(); };

    const amen = ['stayplan_table'];
    const therapy = (name: string, extra = {}) => call('POST', '/therapies', { name: `${TAG} ${name}`, duration_minutes: 60, required_amenities: amen, ...extra });
    const [abhy, shiro, kizhi, vire, sneha] = [await therapy('Abhyanga'), await therapy('Shirodhara'), await therapy('Kizhi'), await therapy('Virechana', { once_per_course: true, is_purification: true }), await therapy('Snehapana', { before_purification: true })];
    const consult = await call('POST', '/therapies', { name: `${TAG} Consultation`, duration_minutes: 30, is_consultation: true });
    const asha = await call('POST', '/staff', { name: `${TAG} Asha`, gender: 'female', specializations: [abhy.id, shiro.id, kizhi.id, vire.id, sneha.id], weekly_schedule: allWeek });
    const doc = await call('POST', '/staff', { name: `${TAG} Dr Rao`, gender: 'female', role: 'doctor', specializations: [], weekly_schedule: allWeek });
    const troom = await call('POST', '/rooms', { name: `${TAG} Room`, amenities: amen, weekly_schedule: allWeek });
    const croom = await call('POST', '/rooms', { name: `${TAG} Consult room`, amenities: [], weekly_schedule: allWeek });
    // Seen too late in the day for a treatment after it, so these plans start the day after (#1461; nextWeek.test has the other case).
    const guest = async (name: string, leaves: number) => {
      const p = await call('POST', '/patients', { name: `${TAG} ${name}`, gender: 'female', stay: { start_date: REVIEW, end_date: day(leaves) } });
      await prisma.appointment.create({ data: { patient_id: p.id, therapy_id: consult.id, scheduled_date: at(REVIEW), start_time: '23:00', duration_minutes: 30, staff_id: doc.id, room_id: croom.id, co_staff_ids: [], session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
      return p.id as string;
    };
    const of = async (id: string, therapy_id: string) => (await prisma.appointment.findMany({ where: { patient_id: id, therapy_id, scheduled_date: { gt: at(REVIEW) } }, orderBy: { scheduled_date: 'asc' } })).map((a) => a.scheduled_date.toISOString().slice(0, 10));
    const line = (t: { id: string }, sessions?: number) => ({ from_therapy_id: t.id, therapy_id: t.id, sessions });
    const undo = async (ids: string[]) => { await prisma.appointment.deleteMany({ where: { id: { in: ids } } }); };

    const patientOf = (id: string) => prisma.patient.findUniqueOrThrow({ where: { id } });

    // 14 days for a stay longer than the plan, with the reviews of day 7 and 14.
    const long = await guest('Long', 35);
    const two = await call('POST', `/patients/${long}/next-week`, { date: REVIEW, days: 14, lines: [line(abhy, 14), line(shiro, 7), line(kizhi, 7)] });
    assert.equal(two.count, 30, '28 treatments and two reviews');
    assert.deepEqual(await of(long, abhy.id), upTo(14));
    assert.deepEqual(await of(long, shiro.id), upTo(7), 'the first of the two, days in a row');
    assert.deepEqual(await of(long, kizhi.id), upTo(14).slice(7), 'the second follows it');
    assert.deepEqual(await of(long, consult.id), [day(7), day(14)], 'a review every seventh day');
    await undo(two.ids);

    // Without `days` it is the week it always was; 28 days hold four reviews, and no more than 28 is planned.
    assert.equal((await call('GET', `/patients/${long}/next-week?date=${REVIEW}`)).to, day(7));
    assert.equal((await raw('GET', `/patients/${long}/next-week?date=${REVIEW}&days=29`)).status, 400);
    const four = await call('POST', `/patients/${long}/next-week`, { date: REVIEW, days: 28, lines: [line(abhy)] });
    assert.deepEqual(await of(long, abhy.id), upTo(28));
    assert.deepEqual(await of(long, consult.id), [7, 14, 21, 28].map(day));
    await undo(four.ids);

    // This week repeated for the whole plan: the same weekdays, week after week.
    for (const n of [1, 3]) await prisma.appointment.create({ data: { patient_id: long, therapy_id: shiro.id, scheduled_date: at(day(n)), start_time: '11:00', duration_minutes: 60, staff_id: asha.id, room_id: null, co_staff_ids: [], session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
    const onward = await call('GET', `/patients/${long}/next-week?date=${day(7)}&days=21`);
    assert.deepEqual(onward.lines[0].sessions.map((s: { date: string }) => s.date), [8, 10, 15, 17, 22, 24].map(day));
    await prisma.appointment.deleteMany({ where: { patient_id: long, therapy_id: shiro.id } });

    // A stay shorter than the plan: it stops the day before leaving, and says how many days are left.
    const short = await guest('Short', 10);
    const cut = await call('GET', `/patients/${short}/next-week?date=${REVIEW}&days=28`);
    assert.equal(cut.to, day(9)); assert.equal(cut.days_left, 9);
    const nine = await call('POST', `/patients/${short}/next-week`, { date: REVIEW, days: 14, lines: [line(abhy, 14)] });
    assert.deepEqual(await of(short, abhy.id), upTo(9), 'nothing on the leaving day');
    await undo(nine.ids);

    // A closed day and a rest day: skipped, named, and the count kept on the days that are open.
    await prisma.timeOff.create({ data: { entity_type: 'center', date: at(day(4)), start_date: at(day(4)), end_date: at(day(4)), description: `${TAG} Holiday` } });
    await prisma.patient.update({ where: { id: long }, data: { treatment_limits: { rest_days: [{ date: day(6), why: 'after a long journey' }], not_for: [{ therapy_id: kizhi.id, why: 'fever' }] } } });
    const named = await call('GET', `/patients/${long}/next-week?date=${REVIEW}&days=14`);
    assert.deepEqual(named.days_off.map((m: { date: string }) => m.date), [day(4), day(6)]);
    assert.match(named.days_off[0].why, /^The centre is closed for/); assert.equal(named.days_off[1].why, 'A rest day: after a long journey');
    const around = await call('POST', `/patients/${long}/next-week`, { date: REVIEW, days: 14, review: false, lines: [line(abhy, 14), line(shiro, 7)] });
    assert.deepEqual(await of(long, abhy.id), upTo(14).filter((d) => d !== day(4) && d !== day(6)));
    assert.deepEqual(await of(long, shiro.id), [1, 2, 3, 5, 7, 8, 9].map(day), 'seven asked for, seven booked: a closed or rest day only shifts the block');
    await undo(around.ids);
    // Ruled out by the doctor: refused, with the reason.
    const no = await raw('POST', `/patients/${long}/next-week`, { date: REVIEW, days: 14, review: false, lines: [line(kizhi, 2)] });
    assert.equal(no.status, 409);
    assert.equal((await no.json()).missing[0].why, 'Not for this patient: fever');

    // No free time on one day: nothing is booked, the day is named, and the rest books only when the admin says so.
    await prisma.timeOff.create({ data: { entity_type: 'staff', entity_id: asha.id, date: at(day(9)), start_date: at(day(9)), end_date: at(day(9)), description: `${TAG} Leave` } });
    const body = { date: REVIEW, days: 14, review: false, lines: [line(abhy, 14)] };
    const refused = await raw('POST', `/patients/${long}/next-week`, body);
    assert.equal(refused.status, 409);
    const gap = await refused.json();
    assert.deepEqual(gap.missing.map((m: { date: string; name: string }) => [m.date, m.name]), [[day(9), `${TAG} Abhyanga`]]);
    assert.match(gap.missing[0].why, /nobody who gives it is in/); assert.equal(gap.others, 11);
    assert.deepEqual(await of(long, abhy.id), [], 'a refused plan left bookings behind');
    assert.equal((await raw('POST', `/patients/${long}/next-week`, { ...body, leave_out: [{ therapy_id: abhy.id, date: day(8) }] })).status, 409, 'only the days named may be left out');
    const rest = await call('POST', `/patients/${long}/next-week`, { ...body, leave_out: gap.missing.map((m: { therapy_id: string; date: string }) => ({ therapy_id: m.therapy_id, date: m.date })) });
    assert.equal(rest.count, 11);
    await undo(rest.ids);

    // Eleven of the twelve open days: the one with no therapist gives way to the one left over, and the sheet is told before booking.
    const told = await call('GET', `/patients/${long}/next-week?date=${REVIEW}&days=14&review=false&start=${shiro.id}:11`);
    assert.deepEqual(told.lines[0].moved, [{ from: day(9), to: day(14) }]);
    const moved = await call('POST', `/patients/${long}/next-week`, { ...body, lines: [line(shiro, 11)] });
    assert.deepEqual(await of(long, shiro.id), upTo(14).filter((d) => ![4, 6, 9].map(day).includes(d)));
    await undo(moved.ids);
    await prisma.timeOff.deleteMany({ where: { description: `${TAG} Leave` } });

    // A purification is once, after its preparation, and never waits for empty days (#365, #375).
    const pure = await guest('Pure', 20);
    const course = await call('POST', `/patients/${pure}/next-week`, { date: REVIEW, days: 14, review: false, lines: [line(vire, 14), line(sneha, 3)] });
    assert.deepEqual(await of(pure, sneha.id), [1, 2, 3].map(day));
    assert.deepEqual(await of(pure, vire.id), [day(5)], 'once, the first open day after the preparation');
    await undo(course.ids);

    // The diet, who prescribed it and who entered it, all taken back by the one Undo.
    const [sattvic, weightDiet, after] = await Promise.all(['General sattvic plan', 'Weight and metabolism (sthaulya)', 'After purification (samsarjana krama)'].map((name) => prisma.dietTemplate.findFirstOrThrow({ where: { name } })));
    const ate = await guest('Diet', 20);
    await prisma.patient.update({ where: { id: ate }, data: { food_limits: 'No dairy', doctor_plan: 'Rest after lunch' } });
    await prisma.dietPlanSegment.create({ data: { patient_id: ate, start_date: at(REVIEW), end_date: at(day(20)), template_id: sattvic.id, overrides: { therapy_lunch: 'Rice gruel only' } } });
    const segments = async () => (await prisma.dietPlanSegment.findMany({ where: { patient_id: ate }, orderBy: { start_date: 'asc' } })).map((g) => [g.id, g.template_id, g.start_date.toISOString().slice(0, 10), g.end_date.toISOString().slice(0, 10), g.overrides]);
    const before = await segments();
    const sheet = await call('GET', `/patients/${ate}/next-week?date=${REVIEW}&days=14`);
    assert.equal(sheet.prescriber_id, doc.id, 'the doctor they last saw is offered');
    assert.deepEqual(sheet.diet, { from: day(1), now: 'General sattvic plan', purification: false, food_limits: 'No dairy' });
    const order = { date: REVIEW, days: 14, name: 'Weight', diet_template_id: weightDiet.id, prescriber_id: doc.id, lines: [line(abhy, 14)] };
    const booked = await call('POST', `/patients/${ate}/next-week`, order);
    assert.equal(booked.diet, weightDiet.name);
    assert.deepEqual((await segments()).map((g) => g.slice(1, 4)), [[sattvic.id, REVIEW, REVIEW], [weightDiet.id, day(1), day(20)]], 'the segment points at its plan, to the leaving day');
    const patient = () => prisma.patient.findUniqueOrThrow({ where: { id: ate } });
    assert.equal((await patient()).food_limits, 'No dairy');
    assert.match((await patient()).doctor_plan!, new RegExp(`^Rest after lunch\\nBooked plan: Weight, Thu 6 Jun to Wed 19 Jun\\. ${TAG} Abhyanga ×13\\. Diet: Weight and metabolism \\(sthaulya\\)\\. Prescribed by ${TAG} Dr Rao, entered by .+ on `));
    await call('POST', `/patients/${ate}/next-week/undo`, { undo_id: booked.undo_id });
    assert.deepEqual(await segments(), before, 'Undo puts the diet back, with what was written for them alone');
    assert.equal((await patient()).doctor_plan, 'Rest after lunch');
    assert.deepEqual([...(await of(ate, abhy.id)), ...(await of(ate, consult.id))], []);
    assert.equal((await raw('POST', `/patients/${ate}/next-week/undo`, { undo_id: booked.undo_id })).status, 404, 'undone once');
    // What the doctor wrote since stays when the plan is undone.
    const again = await call('POST', `/patients/${ate}/next-week`, order);
    await prisma.patient.update({ where: { id: ate }, data: { doctor_plan: 'Stop the Abhyanga' } });
    await call('POST', `/patients/${ate}/next-week/undo`, { undo_id: again.undo_id });
    assert.equal((await patient()).doctor_plan, 'Stop the Abhyanga');
    // A purification's diet is the doctor's, dated by the course: a plan never replaces it.
    await prisma.dietPlanSegment.create({ data: { patient_id: ate, start_date: at(day(5)), end_date: at(day(9)), template_id: after.id } });
    const held = await segments();
    const keeps = await call('POST', `/patients/${ate}/next-week`, order);
    assert.deepEqual([keeps.diet, keeps.diet_kept], [null, true]);
    assert.deepEqual(await segments(), held);
    await call('POST', `/patients/${ate}/next-week/undo`, { undo_id: keeps.undo_id });

    // No diet on the day the plan is made: it starts that day, never before they arrive, so the arrival day has meals (#1445).
    const fresh = await guest('Fresh', 20);
    const eats = async () => (await prisma.dietPlanSegment.findMany({ where: { patient_id: fresh } })).map((g) => [g.template_id, g.start_date.toISOString().slice(0, 10), g.end_date.toISOString().slice(0, 10)]);
    assert.equal((await call('GET', `/patients/${fresh}/next-week?date=${REVIEW}&days=14`)).diet.from, REVIEW);
    const first = await call('POST', `/patients/${fresh}/next-week`, order);
    assert.deepEqual(await eats(), [[weightDiet.id, REVIEW, day(20)]], 'from the arrival day to the leaving day');
    await call('POST', `/patients/${fresh}/next-week/undo`, { undo_id: first.undo_id });
    assert.deepEqual(await eats(), [], 'Undo leaves them with no diet again');

    // Mid-stay, the doctor picks a standard plan on the round: the planner opens filled with it, not with this week again.
    const mid = await guest('Mid', 20);
    for (const n of [-2, -1, 2]) await prisma.appointment.create({ data: { patient_id: mid, therapy_id: n === -1 ? kizhi.id : abhy.id, scheduled_date: at(day(n)), start_time: '15:00', duration_minutes: 60, staff_id: asha.id, room_id: troom.id, co_staff_ids: [], session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
    const said = `From Thu 6 Jun: Back care, 14 days. ${TAG} Abhyanga ×10, ${TAG} Shirodhara ×5, Moon bath ×3. Diet: ${weightDiet.name}.`;
    const midPlan = async () => call('GET', `/patients/${mid}/next-week?date=${REVIEW}&days=14`);
    await prisma.patient.update({ where: { id: mid }, data: { doctor_plan: said } });
    assert.equal((await midPlan()).chosen, null, 'typed at the desk, not chosen by a doctor');
    await prisma.auditLog.create({ data: { admin_id: doc.id, action: 'round', entity_type: 'patient', entity_id: mid, new_value: { date: REVIEW, staff_id: doc.id, by: doc.name, changed: true, plan: said } } });
    const opened = await midPlan();
    assert.deepEqual([opened.chosen.name, opened.chosen.days, opened.chosen.diet_template_id, opened.chosen.by, opened.chosen.date], ['Back care', 14, weightDiet.id, doc.name, REVIEW]);
    assert.deepEqual(opened.chosen.lines, [{ therapy_id: abhy.id, sessions: 10 }, { therapy_id: shiro.id, sessions: 5 }]);
    assert.equal(opened.chosen.unread, 'Moon bath ×3', 'a therapy the centre does not have is said, never guessed');
    assert.deepEqual(opened.booked, [{ therapy_name: `${TAG} Abhyanga`, count: 1 }]);
    const taken = await call('POST', `/patients/${mid}/next-week`, { ...order, name: 'Back care', review: false, fresh: true, lines: [line(abhy, 10), line(shiro, 5)] });
    assert.equal(taken.count, 14, 'ten and five, less the one already booked');
    assert.deepEqual(await of(mid, abhy.id), upTo(11).filter((d) => d !== day(4)), 'ten open days, past the holiday'); assert.deepEqual(await of(mid, kizhi.id), [], 'last week is not repeated');
    assert.equal((await prisma.appointment.findFirstOrThrow({ where: { patient_id: mid, therapy_id: abhy.id, scheduled_date: at(day(1)) } })).start_time, '15:00', 'at the hour they are used to');
    assert.equal((await midPlan()).chosen, null, 'once booked, the choice is spent');
    await call('POST', `/patients/${mid}/next-week/undo`, { undo_id: taken.undo_id });
    assert.deepEqual([await of(mid, abhy.id), (await patientOf(mid)).doctor_plan], [[day(2)], said], 'one Undo leaves what was there before');
    assert.equal((await midPlan()).chosen.name, 'Back care', 'and the choice is offered again');

    console.log('PASS stayPlan');
  } finally {
    await tidy(prisma).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
