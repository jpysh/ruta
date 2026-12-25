/**
 * The morning check: a nurse's private link lists every guest who slept here, saves one check each, and an unusual
 * reading or "unwell" reaches the admin and the doctor once. Off, or for anyone else's link, there is nothing.
 * The list is about today by the centre's clock, so its guests are made around today. Needs a running server.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { centreClock, gives } from '../availability.js';
import { checkReading } from '../readings.js';
import { requireDemoData } from './demoGuard.js';

const prisma = new PrismaClient();
const API = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;
const tag = `MC${Date.now()}`;

// Two limits are the guideline's own, in the morning only; every other limit is the shared one.
assert.ok(!checkReading('pulse', '44').ask && checkReading('pulse', '44', true).ask && !checkReading('pulse', '45', true).ask);
assert.ok(!checkReading('bp', '100/39').ask && checkReading('bp', '100/39', true).ask && !checkReading('bp', '100/40', true).ask);
// A nurse with no treatments ticked is booked for none; a therapist with none ticked still gives every one.
const massage = { id: 'm', is_consultation: false };
assert.deepEqual([{ morning_check: true, specializations: [] }, { morning_check: false, specializations: [] }, { morning_check: true, specializations: ['m'] }].map((s) => gives({ role: 'therapist', ...s }, massage)), [false, true, true]);

await requireDemoData(prisma);
const was = (await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } }));
const today = centreClock(was.timezone).date;
const at = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000);
const login = await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
const admin = { Authorization: `Bearer ${login.token}` };
const staff = (name: string, more: object) => prisma.staff.create({ data: { name: `${name} ${tag}`, gender: 'female', specializations: [], weekly_schedule: {}, link_token: `${name}${tag}xxxxxxxxxxxxxxxxxxxx`.replace(/\s/g, ''), ...more } });
const guest = async (name: string, from: number, to: number, stay: object = {}) => {
  const p = await prisma.patient.create({ data: { name: `${name} ${tag}`, gender: 'female', link_token: `${name}${tag}yyyyyyyyyyyyyyyyyyyy` } });
  await prisma.patientStay.create({ data: { patient_id: p.id, start_date: at(from), end_date: at(to), duration_days: to - from + 1, ...stay } });
  return p;
};
const get = (token: string | null, path = '/morning') => fetch(`${API}/public/link/${token}${path}`);
const put = (token: string | null, id: string, body: object) => fetch(`${API}/public/link/${token}/morning/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
type Row = { patient_id: string; diet: string | null; next: string | null; last: unknown; done: { text: string } | null; told: { seen: boolean } | null };
const ours = async (token: string | null, ids: string[]) => ((await (await get(token)).json()) as Row[]).filter((r) => ids.includes(r.patient_id));

const nurse = await staff('Nurse', { morning_check: true }), other = await staff('Other', {}), doctor = await staff('Doc', { role: 'doctor' });
const people = await Promise.all([guest('Asha', -3, 5), guest('Bina', -1, 0), guest('Chitra', 0, 5), guest('Devi', -2, 5, { companion: true }), guest('Esha', -2, 5, { on_site: false })]);
const [asha, bina] = people, ids = people.map((p) => p.id);
const fast = await prisma.dietTemplate.create({ data: { name: `Fast ${tag}`, therapy_lunch: 'Broth', rest_lunch: 'Broth' } });
await prisma.dietPlanSegment.create({ data: { patient_id: asha.id, start_date: at(-2), end_date: at(5), template_id: fast.id } });
try {
  await prisma.settings.update({ where: { id: 'singleton' }, data: { morning_check: false } });
  assert.equal((await get(nurse.link_token)).status, 403, 'a centre with no morning check has none');
  assert.equal((await put(nurse.link_token, asha.id, { feeling: 'well' })).status, 403);
  await prisma.settings.update({ where: { id: 'singleton' }, data: { morning_check: true } });
  assert.deepEqual(await Promise.all([other.link_token, asha.link_token].map(async (t) => (await get(t)).status)), [403, 403], 'not on another therapist\'s link, nor a guest\'s');

  // From the morning after arriving to the morning they leave; not a companion, nor someone who sleeps elsewhere.
  const list = await ours(nurse.link_token, ids);
  assert.deepEqual(list.map((r) => r.patient_id).sort(), [asha.id, bina.id].sort());
  const row = list.find((r) => r.patient_id === asha.id)!;
  assert.deepEqual([row.diet, row.next, row.last], [`Fast ${tag}, day 3`, 'No next diet dated', null]);
  assert.equal((await put(nurse.link_token, people[2].id, { feeling: 'well' })).status, 404, 'only a guest on the list');

  assert.equal((await put(nurse.link_token, asha.id, { bp: '120' , feeling: 'well' })).status, 400, 'an impossible reading is refused');
  assert.equal((await put(nurse.link_token, asha.id, { bp: '110/70' })).status, 400, 'how they feel is asked');
  const odd = { bp: '85 50', pulse: '43', weight: '61.5', feeling: 'so_so', note: 'Dizzy on standing' };
  assert.match((await (await put(nurse.link_token, asha.id, odd)).json()).error, /unusual/);
  assert.equal((await ours(nurse.link_token, [asha.id]))[0].done, null, 'nothing is saved until it is confirmed');
  // Sent twice on a poor signal: one check, one thing told.
  await Promise.all([put(nurse.link_token, asha.id, { ...odd, sure: true }), put(nurse.link_token, asha.id, { ...odd, sure: true })]);
  const count = () => prisma.auditLog.count({ where: { action: 'check', entity_id: asha.id } });
  assert.equal(await count(), 1);
  const alerts = async () => ((await (await fetch(`${API}/link-alerts`, { headers: admin })).json()) as { guest: string; kind: string; note: string; treatment: string }[]).filter((a) => a.guest === asha.name);
  assert.deepEqual((await alerts()).map((a) => [a.kind, a.note, a.treatment]), [['reading', 'BP 85/50, Pulse 43 · Dizzy on standing', 'Morning check']]);
  const round = (await (await get(doctor.link_token, '/round')).json()) as { patient_id: string; unwell: { note: string } | null; facts: { readings: string[] } }[];
  const seen = round.find((r) => r.patient_id === asha.id)!;
  assert.equal(seen.unwell?.note, 'BP 85/50, Pulse 43 · Dizzy on standing', 'it leads the doctor\'s round');
  assert.match(seen.facts.readings[0], /BP 85\/50.*felt so-so/, 'and is with their readings');
  // Corrected: the later one stands and what the first said is taken back.
  assert.equal((await put(nurse.link_token, asha.id, { bp: '115/75', pulse: '63', weight: '61.5', feeling: 'well' })).status, 200);
  assert.deepEqual([await count(), (await alerts()).length], [1, 0]);
  // Unwell is told with normal readings, and named on the row.
  await put(nurse.link_token, asha.id, { bp: '115/75', feeling: 'unwell' });
  assert.deepEqual((await alerts()).map((a) => a.kind), ['unwell']);
  assert.deepEqual((await ours(nurse.link_token, [asha.id]))[0].told, { seen: false });
  // A doctor's unusual reading tells nobody: they have seen it. Their "unwell" tells the admin, once, however it is said.
  const told = () => prisma.linkIssue.findMany({ where: { patient_id: bina.id } });
  const tell = (token: string | null, body: object) => fetch(`${API}/public/link/${token}/issues`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  await put(doctor.link_token, bina.id, { pulse: '43', feeling: 'well', sure: true });
  assert.equal((await told()).length, 0);
  await put(doctor.link_token, bina.id, { feeling: 'unwell', note: 'Dizzy' });
  assert.deepEqual((await told()).map((i) => [i.kind, i.note, i.staff_id]), [['unwell', 'Dizzy', doctor.id]]);
  // Bina leaves today, so they are on the round only while someone else says they are unwell; Asha is in house.
  await tell(doctor.link_token, { kind: 'unwell', patient_id: asha.id, note: 'Keep in bed' });
  assert.deepEqual((await alerts()).map((a) => [a.kind, a.note, a.treatment]), [['unwell', 'Keep in bed', null]], 'the doctor\'s words replace the nurse\'s: one card');
  await put(nurse.link_token, asha.id, { bp: '115/75', feeling: 'unwell', note: 'Still dizzy' });
  const both = await alerts();
  assert.ok(both.length === 1 && /^Still dizzy · Also said by .*: Keep in bed$/.test(both[0].note), `one card a guest, nobody's words lost: ${JSON.stringify(both)}`);
  await put(nurse.link_token, asha.id, { bp: '115/75', feeling: 'well' });
  assert.deepEqual((await alerts()).map((a) => a.note), ['Keep in bed'], 'a nurse never takes back what a doctor said');
  await put(doctor.link_token, asha.id, { feeling: 'well' });
  assert.equal((await alerts()).length, 0, 'the doctor does');
  assert.equal((await tell(nurse.link_token, { kind: 'unwell', patient_id: asha.id })).status, 400, 'only a doctor names a guest');
  assert.equal((await tell(doctor.link_token, { kind: 'unwell', patient_id: people[3].id })).status, 404, 'and only one on the round');
  // Before the week is planned: why they came and what they must not eat, and nothing where nothing is written.
  await prisma.patient.update({ where: { id: asha.id }, data: { food_limits: 'No dairy' } });
  const facts = (await (await get(doctor.link_token, '/round')).json()) as { patient_id: string; facts: { about: string[] } }[];
  assert.deepEqual([asha, people[2]].map((p) => facts.find((r) => r.patient_id === p.id)!.facts.about), [['Food limits: No dairy'], []]);
  // A check decides nothing: the diet is as it was.
  assert.equal(await prisma.dietPlanSegment.count({ where: { patient_id: asha.id, start_date: at(-2), end_date: at(5), template_id: fast.id } }), 1);
  console.log('PASS morningCheck');
} finally {
  await prisma.settings.update({ where: { id: 'singleton' }, data: { morning_check: was.morning_check } });
  await prisma.linkIssue.deleteMany({ where: { staff_id: { in: [nurse.id, other.id, doctor.id] } } });
  await prisma.auditLog.deleteMany({ where: { entity_id: { in: ids } } });
  await prisma.dietPlanSegment.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.dietTemplate.delete({ where: { id: fast.id } });
  await prisma.patientStay.deleteMany({ where: { patient_id: { in: ids } } });
  await prisma.patient.deleteMany({ where: { id: { in: ids } } });
  await prisma.staff.deleteMany({ where: { id: { in: [nurse.id, other.id, doctor.id] } } });
  await prisma.$disconnect();
}
