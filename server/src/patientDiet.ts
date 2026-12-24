/**
 * A patient's meals by date (#285 story 7): the plans they follow through a stay, each
 * starting where the last ended and the last running to the leaving date. Storage is the
 * DietPlanSegment table the day sheet already reads; this only keeps the segments tidy.
 */
import type { AppointmentStatus, PrismaClient } from '@prisma/client';
import { everydayFrom, stepsOf } from './dietResolution.js';
import { dayName } from './dayCheck.js';

const DAY_MS = 86400000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const before = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - DAY_MS);

/** How many patients still have each plan ahead of them or under way: the number an edit to a plan reaches. */
export async function patientsOnPlans(prisma: PrismaClient) {
  const zone = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  const today = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date())}T00:00:00.000Z`);
  const rows = await prisma.dietPlanSegment.findMany({ where: { end_date: { gte: today }, template_id: { not: null } }, select: { template_id: true, patient_id: true } });
  const sets = new Map<string, Set<string>>();
  for (const r of rows) sets.set(r.template_id!, (sets.get(r.template_id!) ?? new Set()).add(r.patient_id));
  return new Map([...sets].map(([id, who]) => [id, who.size]));
}

/** The stay a date falls in, else the next one to come, else the last one. */
export async function stayFor(patientId: string, date: string, prisma: PrismaClient) {
  const day = new Date(`${date}T00:00:00.000Z`);
  return (await prisma.patientStay.findFirst({ where: { patient_id: patientId, start_date: { lte: day }, end_date: { gte: day } } }))
    ?? (await prisma.patientStay.findFirst({ where: { patient_id: patientId, start_date: { gt: day } }, orderBy: { start_date: 'asc' } }))
    ?? (await prisma.patientStay.findFirst({ where: { patient_id: patientId }, orderBy: { end_date: 'desc' } }));
}

/** The timeline inside one stay, with a gap shown as "not decided" so nothing is silently blank. */
export async function dietTimeline(patientId: string, date: string, prisma: PrismaClient) {
  const stay = await stayFor(patientId, date, prisma);
  if (!stay) return null;
  const segs = await prisma.dietPlanSegment.findMany({
    where: { patient_id: patientId, start_date: { lte: stay.end_date }, end_date: { gte: stay.start_date } },
    orderBy: { start_date: 'asc' },
    include: { Template: { select: { id: true, name: true, steps: true } } },
  });
  const everyday = await prisma.dietTemplate.findFirst({ where: { purpose: 'everyday' }, orderBy: [{ is_active: 'desc' }, { name: 'asc' }], select: { name: true } });
  const users = await patientsOnPlans(prisma);
  const from = ymd(stay.start_date);
  const entries = segs.map((s, i) => {
    const start = s.start_date < stay.start_date ? from : ymd(s.start_date);
    const next = segs[i + 1];
    // Once its steps are done they eat the everyday plan, and this line says from when.
    const over = everyday && everydayFrom({ start: s.start_date, end: next ? before(ymd(next.start_date)) : stay.end_date, steps: stepsOf(s.Template).length });
    return {
      id: s.id, from: start,
      // Each runs until the next begins, and the last to the leaving date.
      to: next ? ymd(before(ymd(next.start_date))) : ymd(stay.end_date),
      template_id: s.template_id,
      name: `${s.Template?.name || s.template_label || 'Own plan'}${over ? `, then ${everyday.name} from ${dayName(ymd(over)).replace(',', '')}` : ''}`,
      patients: users.get(s.template_id ?? '') ?? 0,
      changed_for_patient: !!s.overrides && Object.keys(s.overrides as object).length > 0,
    };
  });
  if (!entries.length || entries[0].from > from) entries.unshift({ id: '', from, to: entries[0] ? ymd(before(entries[0].from)) : ymd(stay.end_date), template_id: null, name: 'Not decided yet', patients: 0, changed_for_patient: false });
  return { stay: { id: stay.id, start: from, end: ymd(stay.end_date) }, entries };
}

/**
 * Start a plan on a date: whatever ran from then on is replaced, whatever ran before is
 * ended the day before. Nothing else about the earlier plan changes.
 */
export async function startDietFrom(patientId: string, from: string, templateId: string, prisma: PrismaClient) {
  const stay = await stayFor(patientId, from, prisma);
  const day = new Date(`${from}T00:00:00.000Z`);
  if (!stay || day < stay.start_date || day > stay.end_date) return { error: 'That date is outside their stay.' as const };
  const template = await prisma.dietTemplate.findUnique({ where: { id: templateId } });
  if (!template) return { error: 'That plan does not exist.' as const };
  await prisma.$transaction(dietFromWrites(patientId, from, stay.end_date, templateId, prisma));
  return { ok: true as const };
}

/** The writes behind startDietFrom, so a plan can book its treatments and its diet in one transaction (#1428). */
const dietFromWrites = (patientId: string, from: string, end: Date, templateId: string, prisma: PrismaClient) => {
  const day = new Date(`${from}T00:00:00.000Z`);
  return [
    prisma.dietPlanSegment.deleteMany({ where: { patient_id: patientId, start_date: { gte: day, lte: end } } }),
    prisma.dietPlanSegment.updateMany({ where: { patient_id: patientId, start_date: { lt: day }, end_date: { gte: day } }, data: { end_date: before(from) } }),
    prisma.dietPlanSegment.create({ data: { patient_id: patientId, start_date: day, end_date: end, template_id: templateId } }),
  ];
};

/** A stay that now ends later: the plan that ran to the old leaving date runs to the new one. */
export async function extendDiet(patientId: string, oldEnd: Date, newEnd: Date, prisma: PrismaClient) {
  if (newEnd <= oldEnd) return;
  await prisma.dietPlanSegment.updateMany({ where: { patient_id: patientId, end_date: oldEnd }, data: { end_date: newEnd } });
}

/** A whole stay moved by `days` (#1255): its diet moves with it, so a staged course still starts on the arrival day. */
export async function shiftDiet(patientId: string, start: Date, end: Date, days: number, prisma: PrismaClient) {
  const segs = await prisma.dietPlanSegment.findMany({ where: { patient_id: patientId, start_date: { gte: start }, end_date: { lte: end } } });
  const by = (d: Date) => new Date(d.getTime() + days * DAY_MS);
  await prisma.$transaction(segs.map((g) => prisma.dietPlanSegment.update({ where: { id: g.id }, data: { start_date: by(g.start_date), end_date: by(g.end_date) } })));
}

const PURIFICATION = ['before_purification', 'oleation', 'after_purification'];
const ofPurification = (t?: { purpose: string | null } | null) => PURIFICATION.includes(t?.purpose ?? '');
const shiftISO = (iso: string, n: number) => ymd(new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS));

/**
 * The diets a booked purification course asks for (#986): internal oleation from
 * the first Snehapana (else three days before), after-purification for five days
 * from Virechana, then the usual plan. Null when no course is booked, the centre
 * lacks those plans, or the stay already follows them.
 */
export async function courseDiet(patientId: string, date: string, prisma: PrismaClient) {
  const stay = await stayFor(patientId, date, prisma);
  if (!stay) return null;
  const inStay = { patient_id: patientId, status: { notIn: ['cancelled', 'no_show'] as AppointmentStatus[] }, scheduled_date: { gte: stay.start_date, lte: stay.end_date } };
  const purge = await prisma.appointment.findFirst({ where: { ...inStay, Therapy: { once_per_course: true, is_purification: true, before_purification: false } }, orderBy: { scheduled_date: 'asc' } });
  if (!purge) return null;
  const v = ymd(purge.scheduled_date);
  const oil = await prisma.appointment.findFirst({ where: { ...inStay, scheduled_date: { gte: stay.start_date, lt: purge.scheduled_date }, Therapy: { before_purification: true } }, orderBy: { scheduled_date: 'asc' } });
  const templates = await prisma.dietTemplate.findMany({ orderBy: { name: 'asc' } });
  const forUse = (p: string) => templates.find((t) => t.purpose === p);
  const oleation = forUse('oleation'), after = forUse('after_purification');
  if (!oleation || !after) return null;
  const segs = await prisma.dietPlanSegment.findMany({ where: { patient_id: patientId, start_date: { lte: stay.end_date }, end_date: { gte: stay.start_date } }, orderBy: { start_date: 'asc' } });
  const own = templates.find((t) => t.id === segs[0]?.template_id && !ofPurification(t));
  const usual = own ?? templates.find((t) => !ofPurification(t));
  const start = ymd(stay.start_date), end = ymd(stay.end_date);
  const o = oil ? ymd(oil.scheduled_date) : shiftISO(v, -3);
  const prep = forUse('before_purification');
  const parts = [
    { from: o < start ? start : o, template_id: oleation.id, name: oleation.name },
    { from: v, template_id: after.id, name: after.name },
    ...(usual && shiftISO(v, 5) <= end ? [{ from: shiftISO(v, 5), template_id: usual.id, name: usual.name }] : []),
  ];
  // The plan after is a suggestion; a stay already on the two course diets on their days is following it.
  const follows = parts.slice(0, 2).every((p) => segs.some((s) => s.template_id === p.template_id && ymd(s.start_date) === p.from));
  // Days before oleation with no plan at all get the preparation diet.
  const undecided = !segs.length || ymd(segs[0].start_date) > start;
  if (prep && undecided && parts[0].from > start) parts.unshift({ from: start, template_id: prep.id, name: prep.name });
  return follows ? null : { parts };
}

/** Write the course's diets in one go; the answer is what was there, for Undo. */
export async function applyCourseDiet(patientId: string, date: string, prisma: PrismaClient) {
  const course = await courseDiet(patientId, date, prisma);
  if (!course) return null;
  const stay = (await stayFor(patientId, date, prisma))!;
  const previous = await prisma.dietPlanSegment.findMany({ where: { patient_id: patientId, start_date: { lte: stay.end_date }, end_date: { gte: stay.start_date } } });
  for (const p of course.parts) await startDietFrom(patientId, p.from, p.template_id, prisma);
  return { parts: course.parts, previous };
}

/**
 * What a stay plan does to the diet (#1428): the plan they follow on its first day, and
 * the writes that start another. Someone with no diet today starts it today, or on the day
 * they arrive, so the arrival day has meals (#1445); a diet they have holds until then. A purification's diets are dated by the doctor's course,
 * so a stay on one, or with one still to come, keeps them. Food limits are the patient's
 * own and are printed over any plan, so nothing here touches them.
 */
export async function planDiet(patientId: string, planned: string, today: string, templateId: string | null, prisma: PrismaClient) {
  const stay = await stayFor(patientId, planned, prisma);
  const none = { from: planned, now: null as string | null, purification: false, previous: [] as object[], writes: [] as ReturnType<typeof dietFromWrites> };
  if (!stay || ymd(stay.start_date) > planned || ymd(stay.end_date) < planned) return none;
  const previous = await prisma.dietPlanSegment.findMany({ where: { patient_id: patientId, start_date: { lte: stay.end_date }, end_date: { gte: stay.start_date } }, orderBy: { start_date: 'asc' }, include: { Template: { select: { name: true, purpose: true } } } });
  const on = (date: string) => previous.find((s) => ymd(s.start_date) <= date && ymd(s.end_date) >= date);
  const arrived = ymd(stay.start_date) > today ? ymd(stay.start_date) : today;
  const from = arrived < planned && !on(arrived) ? arrived : planned;
  const coming = previous.filter((s) => ymd(s.end_date) >= from);
  const now = on(planned);
  const purification = coming.some((s) => ofPurification(s.Template));
  // Already on that plan to the end: left as it is, with anything written for this patient alone.
  const same = coming.length === 1 && on(from)?.template_id === templateId;
  return {
    from, now: now ? now.Template?.name || now.template_label || 'Own plan' : null, purification,
    previous: previous.map(({ Template: _t, ...s }) => s),
    writes: templateId && !purification && !same ? dietFromWrites(patientId, from, stay.end_date, templateId, prisma) : [],
  };
}

/** Undo: the stay's segments as they were. */
export async function restoreDiet(patientId: string, date: string, previous: { id: string; start_date: string; end_date: string; template_id: string | null; overrides?: unknown; template_label?: string | null; therapy_ids?: string[]; description?: string | null }[], prisma: PrismaClient) {
  const stay = await stayFor(patientId, date, prisma);
  if (!stay) return;
  await prisma.$transaction([
    prisma.dietPlanSegment.deleteMany({ where: { patient_id: patientId, start_date: { lte: stay.end_date }, end_date: { gte: stay.start_date } } }),
    prisma.dietPlanSegment.createMany({ data: previous.map((s) => ({ id: s.id, patient_id: patientId, start_date: new Date(s.start_date), end_date: new Date(s.end_date), template_id: s.template_id, overrides: (s.overrides ?? undefined) as never, template_label: s.template_label ?? null, therapy_ids: s.therapy_ids ?? [], description: s.description ?? null })) }),
  ]);
}
