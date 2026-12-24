/**
 * Starter courses before the centre saves its own (#1015): the defaults, built only
 * from the therapies this centre has; a saved list, even an empty one, wins.
 * Needs API_BASE; puts Settings and the one therapy it retires back as they were.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { PrismaClient, Prisma } from '@prisma/client';

const API_BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 4100}/api`;

async function main() {
  const prisma = new PrismaClient();
  const kati = await prisma.therapy.findFirstOrThrow({ where: { name: 'Kati Vasti' } });
  const abhy = await prisma.therapy.findFirstOrThrow({ where: { name: 'Abhyanga' } });
  const was = (await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } })).starter_courses;
  try {
    await prisma.settings.update({ where: { id: 'singleton' }, data: { starter_courses: Prisma.DbNull } });
    const { token } = await (await fetch(`${API_BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'demo1234' }) })).json();
    const call = (method: string, body?: unknown) => fetch(`${API_BASE}/starter-courses`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
    type Course = { name: string; days: number; diet_template_id: string | null; example: boolean; lines: { therapy_id: string; sessions: number }[]; blocked: string[] };
    const all = async () => (await call('GET')) as Course[];
    const names = async () => (await all()).map((c) => `${c.name} ${c.days}d ${c.lines.length}`);
    const defaults = (back: number) => ['Rejuvenation 7d 3', 'Rejuvenation 14d 3', 'Gentle detox 7d 3', 'Gentle detox 14d 3', 'Stress and sleep 7d 3', `Back pain 7d ${back}`, 'Weight 14d 3', 'Knees and joints 7d 3', 'Eyes 7d 3', 'Monsoon 7d 3', 'Monsoon 14d 3'];
    const one = async (name: string) => (await all()).find((c) => c.name === name)!;

    assert.deepEqual(await names(), defaults(3), 'the defaults on the standard library');
    // #1428: a length and a diet each, said to be examples, and never a purification or an enema course.
    const listed = await all();
    assert.ok(listed.every((c) => c.example));
    const therapies = new Map((await prisma.therapy.findMany()).map((t) => [t.id, t]));
    const given = listed.flatMap((c) => c.lines.map((l) => therapies.get(l.therapy_id)!));
    assert.ok(given.every((t) => !t.once_per_course && !t.before_purification && !/vamana|virechana|snehapana|basti$/i.test(t.name)), 'a default holds what only the doctor sets');
    assert.equal((await prisma.dietTemplate.findUniqueOrThrow({ where: { id: (await one('Weight')).diet_template_id! } })).name, 'Weight and metabolism (sthaulya)');
    await prisma.therapy.update({ where: { id: kati.id }, data: { is_active: false } });
    assert.deepEqual(await names(), defaults(2), 'a therapy the centre does not offer drops out');
    // #1022: a starter the centre cannot give is listed with why, not hidden and not bookable.
    assert.deepEqual([(await one('Stress and sleep')).blocked, (await one('Back pain')).blocked, (await one('Eyes')).blocked], [[], ['Elakizhi needs 2 trained therapists'], []], 'the seed has one therapist trained for Elakizhi, which needs two');
    await prisma.therapy.update({ where: { id: abhy.id }, data: { staff_required: 99 } });
    assert.deepEqual((await one('Stress and sleep')).blocked, ['Abhyanga needs 99 trained therapists'], 'a starter needing more therapists than the centre has says so');
    await prisma.therapy.update({ where: { id: abhy.id }, data: { staff_required: abhy.staff_required } });
    // One saved before lengths and diets is the week it was, and is all the centre is offered (#1428).
    await prisma.settings.update({ where: { id: 'singleton' }, data: { starter_courses: [{ name: 'Our week', lines: [{ therapy_id: abhy.id, sessions: 5 }] }] } });
    assert.deepEqual(await call('GET'), [{ name: 'Our week', days: 7, diet_template_id: null, example: false, lines: [{ therapy_id: abhy.id, sessions: 5 }], blocked: [] }]);
    // Saved with both, it comes back with both; one name can hold a week and a fortnight.
    const diet = (await prisma.dietTemplate.findFirstOrThrow({ where: { name: 'General sattvic plan' } })).id;
    await call('PUT', [{ name: 'Our week', lines: [{ therapy_id: abhy.id, sessions: 5 }] }, { name: 'Our week', days: 14, diet_template_id: diet, lines: [{ therapy_id: abhy.id, sessions: 14 }] }]);
    assert.deepEqual((await all()).map((c) => [c.name, c.days, c.diet_template_id]), [['Our week', 7, null], ['Our week', 14, diet]]);
    await call('PUT', []);
    assert.deepEqual(await names(), [], 'every starter removed stays removed');
    console.log('PASS starters');
  } finally {
    await prisma.therapy.update({ where: { id: kati.id }, data: { is_active: true } });
    await prisma.therapy.update({ where: { id: abhy.id }, data: { staff_required: abhy.staff_required } });
    await prisma.settings.update({ where: { id: 'singleton' }, data: { starter_courses: was ?? Prisma.DbNull } });
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
