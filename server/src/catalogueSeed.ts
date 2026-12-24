import type { PrismaClient } from '@prisma/client';
import { ayurveda } from './kinds/ayurveda.js';

// Every centre starts with these prices: all are marked as examples so a new centre sees at a glance what to replace (#516).
export const EXAMPLE = 'Example price: change it to yours';
/** The example's houses, their price a day, and the plain name each takes in a real centre (#1418). */
export const starterHouses: [string, number, string][] = [['Trishul House', 1600, 'Standard rooms'], ['Nanda House', 2500, 'Deluxe rooms'], ['Special Apartments', 4000, 'Apartments'], ['Huts', 4000, 'Cottages']];

/** Upserted by name, so re-seeding never overwrites a price the centre has since changed. */
export async function ensureStarterCatalogues(db: PrismaClient) {
  for (const [name, days, price] of ayurveda.packages) {
    await db.package.upsert({ where: { name }, update: {}, create: { name, days, price, notes: EXAMPLE } });
  }
  for (const [name, price_per_day] of starterHouses) {
    await db.accommodationType.upsert({ where: { name }, update: {}, create: { name, price_per_day, notes: EXAMPLE } });
  }
}
