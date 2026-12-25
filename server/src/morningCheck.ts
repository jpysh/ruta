/**
 * The morning check: every guest who slept here, a few readings and how they feel, from a private link.
 * Each check is one AuditLog row (action 'check'), as a visit on the doctor's round is, so it is backed up
 * and exported with the rest. It tells a person and decides nothing: an unusual reading or "unwell" goes to
 * the admin's day and the top of the doctor's round; no diet or treatment is ever changed by it.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { centreClock } from './availability.js';
import { loadDietsForDay } from './dietResolution.js';
import { dayName } from './dayCheck.js';
import { CHECK_FIELDS, checkReading, FEELINGS, READING, type CheckField, type Feeling } from './readings.js';

const DAY_MS = 86400000;
type Db = PrismaClient | Prisma.TransactionClient;
export type Check = { date: string; staff_id: string; by: string; readings: Partial<Record<CheckField, string>>; feeling: Feeling; note: string | null };

const clockOf = async (db: Db) => {
  const zone = (await db.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  const { date } = centreClock(zone);
  return { zone, date, today: new Date(`${date}T00:00:00.000Z`) };
};

/** Due a check: slept here last night, so from the morning after arriving to the morning they leave. A companion is a visitor, not a guest in care. */
export const dueCheck = (today: Date): Prisma.PatientStayWhereInput => ({ start_date: { lt: today }, end_date: { gte: today }, on_site: true, companion: false, Patient: { archived_at: null } });

/** "BP 110/70, pulse 64, weight 71.2, felt well": one check in words, for the card, the round and yesterday's line. */
export const checkText = (c: Pick<Check, 'readings' | 'feeling' | 'note'>) =>
  [...CHECK_FIELDS.filter((f) => c.readings[f]).map((f) => `${READING[f]} ${c.readings[f]}`), `felt ${FEELINGS[c.feeling].toLowerCase()}`].join(', ') + (c.note ? `: ${c.note}` : '');

/** Checks of these guests, newest first; one saved again the same morning replaced the first. */
export async function checksOf(patientIds: string[], db: Db, opts: { until?: string; take?: number } = {}) {
  const rows = await db.auditLog.findMany({
    where: { action: 'check', entity_type: 'patient', entity_id: { in: patientIds }, ...(opts.until ? { new_value: { path: ['date'], lte: opts.until } } : {}) },
    orderBy: { timestamp: 'desc' }, ...(opts.take ? { take: opts.take } : {}),
  });
  return rows.map((r) => ({ id: r.id, patient_id: r.entity_id, timestamp: r.timestamp, ...(r.new_value as unknown as Check) }));
}

export async function morningList(who: { id: string }, prisma: PrismaClient) {
  const { zone, date, today } = await clockOf(prisma);
  const stays = await prisma.patientStay.findMany({ where: dueCheck(today), include: { Patient: true, GuestRoom: { select: { name: true } } } });
  const ids = stays.map((s) => s.patient_id);
  const [checks, diets, segs, everyday, told] = await Promise.all([
    checksOf(ids, prisma), loadDietsForDay(today, prisma),
    prisma.dietPlanSegment.findMany({ where: { patient_id: { in: ids }, start_date: { gt: today } }, orderBy: { start_date: 'asc' }, include: { Template: { select: { name: true } } } }),
    prisma.dietTemplate.findMany({ where: { purpose: 'everyday' }, select: { name: true } }),
    prisma.linkIssue.findMany({ where: { patient_id: { in: ids }, created_at: { gte: new Date(today.getTime() - DAY_MS) } }, orderBy: { created_at: 'desc' } }),
  ]);
  const rows = stays.map((s) => {
    const own = checks.filter((c) => c.patient_id === s.patient_id);
    const now = own.find((c) => c.date === date), last = own.find((c) => c.date < date);
    const diet = diets.dietFor(s.Patient, true);
    const self = diets.everydayNext(s.patient_id);
    const dated = segs.find((g) => g.patient_id === s.patient_id && g.start_date <= s.end_date);
    const next = dated && !(self && self.from < dated.start_date) ? { from: dated.start_date, name: dated.Template?.name || dated.template_label || 'Own plan' } : self;
    // A fast goes on until someone dates what follows, so a plan with nothing after it says so. The everyday plan needs nothing after it.
    const open = !!diet.planName && !everyday.some((e) => e.name === diet.planName);
    const issue = now ? told.find((i) => centreClock(zone, i.created_at).date === date && i.patient_id === s.patient_id) : null;
    return {
      patient_id: s.patient_id, name: s.Patient.name, room: s.GuestRoom?.name ?? null,
      day: Math.round((today.getTime() - s.start_date.getTime()) / DAY_MS) + 1, days: Math.round((s.end_date.getTime() - s.start_date.getTime()) / DAY_MS) + 1,
      diet: diet.planName ? `${diet.planName}${diet.day ? `, day ${diet.day}` : ''}` : null,
      next: next && next.from <= s.end_date ? `Then ${next.name} from ${dayName(next.from.toISOString().slice(0, 10)).replace(',', '')}` : open ? 'No next diet dated' : null,
      last: last ? { on: dayName(last.date), text: checkText(last) } : null,
      done: now ? { at: centreClock(zone, now.timestamp).time, by: now.by, mine: now.staff_id === who.id, readings: now.readings, feeling: now.feeling, note: now.note, text: checkText(now) } : null,
      told: issue ? { seen: issue.seen } : null,
    };
  });
  // The order they are walked in: by room, then name. It does not change as checks are saved.
  return rows.sort((a, b) => (a.room ?? '~').localeCompare(b.room ?? '~', 'en', { numeric: true }) || a.name.localeCompare(b.name));
}

export const checkBody = z.object({
  bp: z.string().max(40).default(''), pulse: z.string().max(40).default(''), weight: z.string().max(40).default(''),
  feeling: z.enum(Object.keys(FEELINGS) as [Feeling, ...Feeling[]]), note: z.string().trim().max(500).default(''),
  /** They were asked about an unusual reading and said it is right. */
  sure: z.boolean().optional(),
}).strict();

/**
 * What one person says about a guest, to the admin's red alerts and the doctor's round: one row a guest a day, and
 * saying it again replaces it. A doctor's word also replaces a nurse's; a nurse's never takes away a doctor's.
 * Both the morning check and "Tell the admin" on the doctor's round come through here. The caller holds the guest's row.
 */
export async function tellOf(tx: Prisma.TransactionClient, who: { kind: string; id: string }, patientId: string, zone: string, said: { kind: 'unwell' | 'reading'; note: string | null } | null) {
  const { date } = centreClock(zone);
  const today = (await tx.linkIssue.findMany({ where: { patient_id: patientId, created_at: { gte: new Date(Date.now() - 2 * DAY_MS) } } })).filter((i) => centreClock(zone, i.created_at).date === date);
  const doctors = who.kind === 'doctor' ? [] : (await tx.staff.findMany({ where: { id: { in: today.map((i) => i.staff_id) }, role: 'doctor' }, select: { id: true } })).map((s) => s.id);
  const earlier = today.filter((i) => !doctors.includes(i.staff_id));
  // The same words sent twice stand as they are, so a card already marked seen does not come back.
  const stands = said && earlier.find((i) => i.kind === said.kind && i.note === said.note && (who.kind !== 'doctor' || i.staff_id === who.id));
  await tx.linkIssue.deleteMany({ where: { id: { in: earlier.filter((i) => i !== stands).map((i) => i.id) } } });
  if (said && !stands) await tx.linkIssue.create({ data: { staff_id: who.id, patient_id: patientId, ...said } });
}

export async function saveCheck(who: { kind: string; id: string; name: string }, patientId: string, body: z.infer<typeof checkBody>, prisma: PrismaClient) {
  const { zone, date, today } = await clockOf(prisma);
  const stay = await prisma.patientStay.findFirst({ where: { patient_id: patientId, ...dueCheck(today) } });
  if (!stay) return { status: 404, error: 'Not on this morning\'s list.' };
  const typed = CHECK_FIELDS.map((f) => [f, checkReading(f, body[f], true)] as const);
  const wrong = typed.map(([, c]) => c.error ?? (body.sure ? undefined : c.ask)).find(Boolean);
  if (wrong) return { status: 400, error: wrong };
  const check: Check = { date, staff_id: who.id, by: who.name, readings: Object.fromEntries(typed.filter(([, c]) => c.value).map(([f, c]) => [f, c.value])), feeling: body.feeling, note: body.note || null };
  // One thing said a guest, however many readings are unusual: the admin's day shows one red card, not three.
  const odd = typed.filter(([, c]) => c.ask).map(([f, c]) => `${READING[f]} ${c.value}`);
  const kind = check.feeling === 'unwell' ? 'unwell' : odd.length ? 'reading' : null;
  const said = [odd.join(', '), check.note].filter(Boolean).join(' · ') || null;
  await prisma.$transaction(async (tx) => {
    // Two phones, or one tap sent twice, on the same guest take turns here.
    await tx.$queryRaw`SELECT 1 FROM "Patient" WHERE id = ${patientId} FOR UPDATE`;
    const before = (await checksOf([patientId], tx, { take: 5 })).filter((c) => c.date === date);
    const same = before[0] && checkText(before[0]) === checkText(check);
    if (same) return;
    // Saved again: the later one stands, and the first is kept under another name.
    await tx.auditLog.updateMany({ where: { id: { in: before.map((c) => c.id) } }, data: { action: 'check_replaced' } });
    await tx.auditLog.create({ data: { admin_id: who.id, action: 'check', entity_type: 'patient', entity_id: patientId, new_value: check } });
    // An unusual reading a doctor saves tells nobody: they have seen the number. Unwell is told whoever says it.
    await tellOf(tx, who, patientId, zone, kind && !(who.kind === 'doctor' && kind === 'reading') ? { kind, note: said } : null);
  });
  return { status: 200, row: (await morningList(who, prisma)).find((r) => r.patient_id === patientId) };
}
