/**
 * The centre's standard plans ("starters"): what Plan next week offers the admin and
 * a review on the doctor's round offers the doctor (#1436), read in one place.
 */
import type { PrismaClient } from '@prisma/client';
import { gives } from './availability.js';

export type StarterCourse = { name: string; days: number; diet_template_id: string | null; example: boolean; lines: { therapy_id: string; sessions: number }[]; blocked: string[] };

/** The one line a booked plan keeps in the doctor's plan (#1428): the round shows it, and the next plan replaces it. */
export const BOOKED_PLAN = /^Booked plan: .*$/m;

/**
 * Starters by complaint or programme until the centre saves its own (#1015, #1428): an
 * admin adds the therapies they offer, not the ailments they treat, so each default keeps
 * only the therapies this centre has, and one left with fewer than two is not offered.
 * One name can hold a week and a fortnight; the sheet picks by the plan's length. The day
 * counts are examples, and a line's place in the list is its place in the stay. Never a
 * Snehapana, Vamana, Virechana or enema course: the doctor sets those.
 */
const SATTVIC = 'General sattvic plan';
const DEFAULT_STARTERS: { name: string; days: number; diet?: string; lines: [string, number][] }[] = [
  { name: 'Rejuvenation', days: 7, diet: SATTVIC, lines: [['Abhyanga', 7], ['Shirodhara', 4], ['Njavarakizhi', 3]] },
  { name: 'Rejuvenation', days: 14, diet: SATTVIC, lines: [['Abhyanga', 14], ['Shirodhara', 7], ['Njavarakizhi', 7]] },
  { name: 'Gentle detox', days: 7, diet: SATTVIC, lines: [['Abhyanga', 7], ['Bashpa Sweda', 5], ['Udvartana', 2]] },
  { name: 'Gentle detox', days: 14, diet: SATTVIC, lines: [['Abhyanga', 14], ['Bashpa Sweda', 10], ['Udvartana', 4]] },
  { name: 'Stress and sleep', days: 7, lines: [['Abhyanga', 7], ['Shirodhara', 5], ['Padabhyanga', 2]] },
  { name: 'Back pain', days: 7, lines: [['Abhyanga', 5], ['Kati Vasti', 5], ['Elakizhi', 3]] },
  { name: 'Weight', days: 14, diet: 'Weight and metabolism (sthaulya)', lines: [['Udvartana', 14], ['Bashpa Sweda', 10], ['Podikizhi', 4]] },
  { name: 'Knees and joints', days: 7, lines: [['Abhyanga', 5], ['Janu Vasti', 5], ['Podikizhi', 3]] },
  { name: 'Eyes', days: 7, lines: [['Netra Tarpana', 5], ['Nasya', 5], ['Mukhabhyanga', 2]] },
  { name: 'Monsoon', days: 7, diet: SATTVIC, lines: [['Abhyanga', 7], ['Elakizhi', 4], ['Shirodhara', 3]] },
  { name: 'Monsoon', days: 14, diet: SATTVIC, lines: [['Abhyanga', 14], ['Elakizhi', 7], ['Pizhichil', 7]] },
];
export async function starterCourses(prisma: PrismaClient): Promise<StarterCourse[]> {
  const [settings, diets, therapies, staff, rooms] = await Promise.all([prisma.settings.findUnique({ where: { id: 'singleton' } }), prisma.dietTemplate.findMany({ where: { is_active: true }, select: { id: true, name: true } }), prisma.therapy.findMany({ where: { is_active: true } }), prisma.staff.findMany({ where: { is_active: true } }), prisma.therapyRoom.findMany({ where: { is_active: true } })]);
  // A starter the centre cannot give stays listed with every reason, so the admin sees what to add (#1022).
  const why = (id: string) => {
    const t = therapies.find((x) => x.id === id)!;
    const needed = t.staff_required ?? 1;
    const out = staff.filter((s) => gives(s, t)).length < needed ? [`${t.name} needs ${needed > 1 ? `${needed} trained therapists` : 'a trained therapist'}`] : [];
    if (!rooms.some((r) => t.required_amenities.every((a) => r.amenities.includes(a)))) out.push(`${t.name} needs a room${t.required_amenities.length ? ` with ${t.required_amenities.map((a) => a.replace(/_/g, ' ')).join(' and ')}` : ''}`);
    return out;
  };
  const saved = settings?.starter_courses as { name: string; days?: number; diet_template_id?: string | null; lines: { therapy_id: string; sessions: number }[] }[] | null | undefined;
  // One saved before lengths and diets (#1428) is a week with no diet. A therapy or diet retired since drops out of it.
  const courses = saved
    ? saved.map((c) => ({ ...c, days: c.days ?? 7, diet_template_id: diets.find((d) => d.id === c.diet_template_id)?.id ?? null, example: false, lines: c.lines.filter((l) => therapies.some((t) => t.id === l.therapy_id)) }))
    : DEFAULT_STARTERS.map(({ name, days, diet, lines }) => ({ name, days, diet_template_id: diets.find((d) => d.name === diet)?.id ?? null, example: true, lines: lines.flatMap(([n, sessions]) => { const t = therapies.find((x) => x.name.toLowerCase() === n.toLowerCase()); return t ? [{ therapy_id: t.id, sessions }] : []; }) })).filter((c) => c.lines.length >= 2);
  return courses.filter((c) => c.lines.length).map((c) => ({ ...c, blocked: [...new Set(c.lines.flatMap((l) => why(l.therapy_id)))] }));
}
