/**
 * The centre's standard plans ("starters"): what Plan next week offers the admin and
 * a review on the doctor's round offers the doctor (#1436), read in one place.
 */
import { kindOf } from './kinds/index.js';
import type { PrismaClient } from '@prisma/client';
import { gives } from './availability.js';
import { inWords } from './words.js';

export type StarterCourse = { name: string; days: number; diet_template_id: string | null; example: boolean; lines: { therapy_id: string; sessions: number }[]; blocked: string[] };

/** The one line a booked plan keeps in the doctor's plan (#1428): the round shows it, and the next plan replaces it. */
export const BOOKED_PLAN = /^Booked plan: .*$/m;

export async function starterCourses(prisma: PrismaClient): Promise<StarterCourse[]> {
  const [settings, diets, therapies, staff, rooms] = await Promise.all([prisma.settings.findUnique({ where: { id: 'singleton' } }), prisma.dietTemplate.findMany({ where: { is_active: true }, select: { id: true, name: true } }), prisma.therapy.findMany({ where: { is_active: true } }), prisma.staff.findMany({ where: { is_active: true } }), prisma.therapyRoom.findMany({ where: { is_active: true } })]);
  // A starter the centre cannot give stays listed with every reason, so the admin sees what to add (#1022).
  const why = (id: string) => {
    const t = therapies.find((x) => x.id === id)!;
    const needed = t.staff_required ?? 1;
    const out = staff.filter((s) => gives(s, t)).length < needed ? [`${t.name} needs ${needed > 1 ? inWords(`${needed} trained therapists`) : inWords('a trained therapist')}`] : [];
    if (!rooms.some((r) => t.required_amenities.every((a) => r.amenities.includes(a)))) out.push(`${t.name} needs a room${t.required_amenities.length ? ` with ${t.required_amenities.map((a) => a.replace(/_/g, ' ')).join(' and ')}` : ''}`);
    return out;
  };
  const saved = settings?.starter_courses as { name: string; days?: number; diet_template_id?: string | null; lines: { therapy_id: string; sessions: number }[] }[] | null | undefined;
  // One saved before lengths and diets (#1428) is a week with no diet. A therapy or diet retired since drops out of it.
  const courses = saved
    ? saved.map((c) => ({ ...c, days: c.days ?? 7, diet_template_id: diets.find((d) => d.id === c.diet_template_id)?.id ?? null, example: false, lines: c.lines.filter((l) => therapies.some((t) => t.id === l.therapy_id)) }))
    : kindOf(settings?.centre_kind).starters.map(({ name, days, diet, lines }) => ({ name, days, diet_template_id: diets.find((d) => d.name === diet)?.id ?? null, example: true, lines: lines.flatMap(([n, sessions]) => { const t = therapies.find((x) => x.name.toLowerCase() === n.toLowerCase()); return t ? [{ therapy_id: t.id, sessions }] : []; }) })).filter((c) => c.lines.length >= 2);
  return courses.filter((c) => c.lines.length).map((c) => ({ ...c, blocked: [...new Set(c.lines.flatMap((l) => why(l.therapy_id)))] }));
}

export type ChosenPlan = StarterCourse & { by: string; staff_id: string; /** The day of the round it starts the day after; yesterday at the earliest, so a choice booked late still gets its full length. */ date: string; /** Words in the doctor's line that match no therapy or diet: said on the sheet, never guessed. */ unread: string | null };

/**
 * The standard plan the doctor picked on their round and nobody has booked yet (#1428), read back from the one line the
 * round wrote ("From Thu 6 Jun: Rejuvenation, 14 days. Abhyanga ×14. Diet: ..."), so a count they changed is kept.
 */
export async function chosenPlan(patientId: string, brief: string | null, today: string, prisma: PrismaClient): Promise<ChosenPlan | null> {
  const line = [...(brief ?? '').matchAll(/^From [^:\n]{1,20}: (.+?), (\d{1,2}) days\. (.+)$/gm)].pop();
  if (!line || +line[2] < 1 || +line[2] > 28) return null;
  // ponytail: every visit of one patient, a few dozen rows; add a date bound if a stay ever runs for years.
  const visits = await prisma.auditLog.findMany({ where: { action: 'round', entity_type: 'patient', entity_id: patientId }, orderBy: { timestamp: 'asc' } });
  const wrote = visits.find((v) => (v.new_value as { plan?: string | null } | null)?.plan?.includes(line[0]));
  if (!wrote) return null;
  // Booked since: the choice is spent. An undone booking has another action, so the choice comes back.
  if (await prisma.auditLog.count({ where: { action: 'stay_plan', entity_type: 'patient', entity_id: patientId, timestamp: { gt: wrote.timestamp } } })) return null;
  const [therapies, diets] = await Promise.all([
    prisma.therapy.findMany({ where: { is_active: true, is_consultation: false }, select: { id: true, name: true } }),
    prisma.dietTemplate.findMany({ where: { is_active: true }, select: { id: true, name: true } }),
  ]);
  let rest = line[3];
  const diet = diets.find((d) => rest.includes(`Diet: ${d.name}.`));
  if (diet) rest = rest.replace(`Diet: ${diet.name}.`, '');
  const found: { at: number; therapy_id: string; sessions: number }[] = [];
  // The longest name first, so "Abhyanga" never takes "Four hand Abhyanga ×7". What is read is blanked, which keeps the order of the rest.
  for (const t of therapies.sort((a, b) => b.name.length - a.name.length)) {
    const at = rest.indexOf(`${t.name} ×`);
    const n = at < 0 || (at > 0 && !/[\s,.]/.test(rest[at - 1])) ? null : /^\d{1,2}(?!\d)/.exec(rest.slice(at + t.name.length + 2));
    if (!n || +n[0] < 1 || +n[0] > 28) continue;
    found.push({ at, therapy_id: t.id, sessions: +n[0] });
    const size = t.name.length + 2 + n[0].length;
    rest = rest.slice(0, at) + ' '.repeat(size) + rest.slice(at + size);
  }
  const unread = rest.replace(/[\s,.;]+/g, ' ').trim() || null;
  const { by, staff_id, date } = wrote.new_value as { by: string; staff_id: string; date: string };
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  return { name: line[1], days: +line[2], diet_template_id: diet?.id ?? null, example: false, blocked: [], lines: found.sort((a, b) => a.at - b.at).map(({ therapy_id, sessions }) => ({ therapy_id, sessions })), by, staff_id, date: date > yesterday ? date : yesterday, unread };
}
