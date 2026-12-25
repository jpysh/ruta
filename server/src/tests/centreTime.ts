import type { PrismaClient } from '@prisma/client';

/** The moment the centre's clock shows this time on this day, whatever zone it is in. */
export async function centreTime(day: string, time: string, prisma: PrismaClient) {
  const timeZone = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  const utc = Date.parse(`${day}T${time}:00Z`);
  const shown = Date.parse(`${new Date(utc).toLocaleString('sv-SE', { timeZone }).replace(' ', 'T')}Z`);
  return new Date(utc - (shown - utc));
}
