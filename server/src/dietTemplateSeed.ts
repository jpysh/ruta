import type { PrismaClient } from '@prisma/client';
import { ayurveda } from './kinds/ayurveda.js';

/**
 * Upserted by name, so re-seeding never overwrites a plan the centre has since
 * changed — the whole point of moving these out of code was that edits survive.
 */
export async function ensureStarterDietTemplates(prisma: PrismaClient) {
  for (const tpl of ayurveda.diets) {
    await prisma.dietTemplate.upsert({ where: { name: tpl.name }, update: {}, create: tpl });
  }
  return ayurveda.diets.length;
}
