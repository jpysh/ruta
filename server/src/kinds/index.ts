import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '@prisma/client';
import { EXAMPLE } from '../catalogueSeed.js';
import { ayurveda } from './ayurveda.js';
import { fasting } from './fasting.js';
import { naturopathy } from './naturopathy.js';
import { spa } from './spa.js';
import { yoga } from './yoga.js';
import type { Kind, StarterDiet } from './kind.js';

export const KINDS = { ayurveda, naturopathy, spa, fasting, yoga } satisfies Record<string, Kind>;
export type KindId = keyof typeof KINDS;
export const KIND_IDS = Object.keys(KINDS) as [KindId, ...KindId[]];
/** The example centre every install opens on. */
export const EXAMPLE_KIND: KindId = 'ayurveda';
export const kindOf = (id: string | null | undefined): Kind => KINDS[(id ?? EXAMPLE_KIND) as KindId] ?? KINDS[EXAMPLE_KIND];

const MEALS = ['therapy_breakfast', 'therapy_lunch', 'therapy_dinner', 'therapy_snacks', 'rest_breakfast', 'rest_lunch', 'rest_dinner', 'rest_snacks'] as const;
const sameDiet = (row: Record<string, unknown>, d: StarterDiet) =>
  row.is_active === true && row.description === d.description && MEALS.every((m) => row[m] === (d[m] ?? '')) && isDeepStrictEqual(row.steps, d.steps ?? []);

/**
 * The centre is this kind from now on. The old kind's diets and packages give way to the
 * new one's; one that was edited, or that a patient, a stay or a starter course uses, stays
 * as it is. Therapies, rooms and bookings are never touched here. Starter courses nobody has
 * saved follow the kind by themselves.
 */
export async function setKind(tx: Prisma.TransactionClient, id: KindId) {
  const settings = await tx.settings.findUniqueOrThrow({ where: { id: 'singleton' } });
  if (settings.centre_kind === id) return;
  await tx.settings.update({ where: { id: 'singleton' }, data: { centre_kind: id, ...KINDS[id].facts, ...KINDS[id].words } });
  const was = kindOf(settings.centre_kind), next = KINDS[id];
  const inCourses = new Set(((settings.starter_courses ?? []) as { diet_template_id?: string | null }[]).map((c) => c.diet_template_id));
  for (const row of await tx.dietTemplate.findMany({ where: { name: { in: was.diets.map((d) => d.name) }, Segments: { none: {} } } })) {
    if (!inCourses.has(row.id) && sameDiet(row, was.diets.find((d) => d.name === row.name)!)) await tx.dietTemplate.delete({ where: { id: row.id } });
  }
  for (const [name, days, price] of was.packages) await tx.package.deleteMany({ where: { name, days, price, notes: EXAMPLE, is_active: true, Stays: { none: {} } } });
  // An everyday plan the centre has made its own stays the everyday one.
  const hasEveryday = await tx.dietTemplate.count({ where: { purpose: 'everyday', is_active: true } }) > 0;
  for (const d of next.diets) await tx.dietTemplate.upsert({ where: { name: d.name }, update: {}, create: { ...d, purpose: d.purpose === 'everyday' && hasEveryday ? null : d.purpose } });
  for (const [name, days, price] of next.packages) await tx.package.upsert({ where: { name }, update: {}, create: { name, days, price, notes: EXAMPLE } });
}
