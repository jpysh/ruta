/**
 * The photo of a prescription, kept with the stay (#1428): only an admin sees, adds or removes it; what the phone wrote
 * in the photo is gone; a PDF becomes pictures of its pages; it survives "did not arrive" and its Undo, and goes with
 * the patient. Its own patient in 2030. Needs a running server with poppler: API_BASE.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { requireDemoData } from './demoGuard.js';
import { bareJpeg, jpegSize } from '../readPicture.js';

const API_BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;
const TAG = 'Rxtest', staffEmail = 'rxtest-staff@example.com', doctorName = `${TAG} Dr Rao`;
const file = (name: string) => readFileSync(new URL(`./pictures/${name}`, import.meta.url));
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** A PDF of n empty pages. */
const pdf = (n: number) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count ${n}/Kids[${Array.from({ length: n }, (_, i) => `${i + 3} 0 R`).join(' ')}]>>endobj\n${Array.from({ length: n }, (_, i) => `${i + 3} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]>>endobj`).join('\n')}\ntrailer<</Root 1 0 R>>\n%%EOF`);

async function tidy(prisma: PrismaClient) {
  const patients = (await prisma.patient.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  await prisma.patientStay.deleteMany({ where: { patient_id: { in: patients } } });
  await prisma.patient.deleteMany({ where: { id: { in: patients } } });
  await prisma.staff.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: staffEmail } });
}

// A photo as a phone writes it: the place in an Exif part, and a second small photo after the first.
const plain = file('list.jpg'), place = Buffer.from('Exif\0\0GPS 29.6434 79.4322');
const size = Buffer.alloc(2); size.writeUInt16BE(place.length + 2);
const phone = Buffer.concat([plain.subarray(0, 2), Buffer.from([0xff, 0xe1]), size, place, plain.subarray(2), Buffer.from('second photo GPS 29.6434')]);
const bare = bareJpeg(phone)!;
assert.ok(phone.includes('GPS') && !bare.includes('GPS'), 'the place is gone, from both');
assert.deepEqual(jpegSize(bare), jpegSize(plain), 'and the picture is whole');
assert.equal(bareJpeg(plain.subarray(0, 3000)), null, 'half a photo is not kept');

async function main() {
  const prisma = new PrismaClient();
  try {
    await requireDemoData(prisma);
    await tidy(prisma);
    const login = async (email: string) => ({ Authorization: `Bearer ${(await (await fetch(`${API_BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'demo1234' }) })).json()).token}` });
    const admin = await login('admin@example.com');
    await prisma.user.create({ data: { email: staffEmail, name: 'Staff', role: 'staff', password_hash: (await prisma.user.findFirstOrThrow({ where: { email: 'admin@example.com' } })).password_hash } });
    const staff = await login(staffEmail);
    const patient = await prisma.patient.create({ data: { name: `${TAG} Ida`, gender: 'female', link_token: `${TAG}-guest-link-0123456789` } });
    const stay = await prisma.patientStay.create({ data: { patient_id: patient.id, start_date: at('2030-07-01'), end_date: at('2030-07-14'), duration_days: 14 } });
    const base = `${API_BASE}/patients/${patient.id}/prescriptions`;
    const add = (body: Buffer, type = 'image/jpeg', who: Record<string, string> = admin, to: string = stay.id) => fetch(`${base}?stay=${to}`, { method: 'POST', headers: { 'Content-Type': type, ...who }, body: new Uint8Array(body) });
    const kept = () => prisma.prescriptionPage.count({ where: { patient_id: patient.id } });

    const res = await add(phone);
    assert.equal(res.status, 201, await res.clone().text());
    const [page] = (await res.json()).ids as string[];
    const back = await fetch(`${base}/${page}`, { headers: admin });
    assert.equal(back.headers.get('content-type'), 'image/jpeg'); assert.match(back.headers.get('cache-control')!, /no-store/);
    assert.ok(Buffer.from(await back.arrayBuffer()).equals(bare), 'kept without the place it was taken');

    // Nobody but an admin, on any verb.
    for (const [who, code] of [[{}, 401], [staff, 403]] as [Record<string, string>, number][]) {
      assert.equal((await fetch(base, { headers: who })).status, code);
      assert.equal((await fetch(`${base}/${page}`, { headers: who })).status, code);
      assert.equal((await fetch(`${base}/${page}`, { method: 'DELETE', headers: who })).status, code);
      assert.equal((await add(plain, 'image/jpeg', who)).status, code);
    }
    assert.equal(await kept(), 1, 'a refusal changed nothing');
    const card = async (who: Record<string, string>) => (await fetch(`${API_BASE}/patients/${patient.id}/day?date=2030-07-02`, { headers: who })).json();
    assert.equal((await card(admin)).prescriptions, 1);
    assert.ok(!('prescriptions' in (await card(staff))), "a therapist's account is not told there is one");
    // Not on the guest's link, nor a doctor's or therapist's, nor anywhere public.
    const doctor = await prisma.staff.create({ data: { name: doctorName, gender: 'female', role: 'doctor', specializations: [], weekly_schedule: {}, link_token: `${TAG}-doctor-link-0123456789` } });
    for (const link of [patient.link_token, doctor.link_token]) {
      const said = await (await fetch(`${API_BASE}/public/link/${link}?date=2030-07-02`)).text();
      assert.ok(!/prescription/i.test(said) && !said.includes(page), 'the link says nothing of it');
      for (const path of [`prescriptions`, `prescriptions/${page}`, `patients/${patient.id}/prescriptions/${page}`]) assert.equal((await fetch(`${API_BASE}/public/link/${link}/${path}`)).status, 404, path);
    }
    const someone = await prisma.patient.findFirstOrThrow({ where: { id: { not: patient.id } } });
    assert.equal((await fetch(`${API_BASE}/patients/${someone.id}/prescriptions/${page}`, { headers: admin })).status, 404, "never as another patient's");

    // Type and size.
    assert.equal((await add(Buffer.from('<svg onload=alert(1)>'), 'image/svg+xml')).status, 400);
    assert.equal((await add(Buffer.from('not a photo'))).status, 400);
    assert.equal((await add(plain.subarray(0, 3000))).status, 422, 'half a photo');
    assert.equal((await add(Buffer.concat([plain, Buffer.alloc(3_000_001)]))).status, 413);
    assert.equal((await add(Buffer.concat([plain, Buffer.alloc(9_000_000)]))).status, 413);
    assert.equal((await add(plain, 'image/jpeg', admin, someone.id)).status, 404, 'a stay that is not theirs');

    // A PDF is kept as pictures of its pages, in order; a long or broken one is refused whole.
    const two = await add(pdf(2), 'application/pdf');
    assert.equal(two.status, 201, await two.clone().text());
    for (const id of (await two.json()).ids) assert.deepEqual([...Buffer.from(await (await fetch(`${base}/${id}`, { headers: admin })).arrayBuffer()).subarray(0, 2)], [0xff, 0xd8]);
    assert.match((await (await add(pdf(6), 'application/pdf')).json()).error, /6 pages/);
    assert.equal((await add(Buffer.from('%PDF-1.4 broken'), 'application/pdf')).status, 422);
    assert.equal(await kept(), 3);

    // "Did not arrive" takes the stay; its Undo brings the paper back with it.
    const gone = await (await fetch(`${API_BASE}/patients/${patient.id}/stays/${stay.id}/did-not-arrive`, { method: 'POST', headers: admin })).json();
    assert.equal((await fetch(`${API_BASE}/stays/did-not-arrive/undo`, { method: 'POST', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ undo_id: gone.undo_id }) })).status, 200);
    assert.equal((await card(admin)).prescriptions, 3);

    assert.equal((await fetch(`${base}/${page}`, { method: 'DELETE', headers: admin })).status, 200);
    assert.equal((await fetch(`${base}/${page}`, { headers: admin })).status, 404, 'removed');
    // With nothing given they are deleted for good, and the paper with them.
    assert.equal((await fetch(`${API_BASE}/patients/${patient.id}/remove`, { method: 'POST', headers: { ...admin, 'Content-Type': 'application/json' }, body: '{}' })).status, 200);
    assert.equal(await prisma.patient.count({ where: { id: patient.id } }), 0); assert.equal(await kept(), 0, 'the paper goes with the patient');
    console.log('PASS prescriptionPages');
  } finally {
    await tidy(prisma).catch(() => {});
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.stack : e); process.exit(1); });
