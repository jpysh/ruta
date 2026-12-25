import { Router, type Request, type Response } from 'express';
import { PrismaClient, Prisma, type ProgramEvent } from '@prisma/client';
import { loadEvents, loadProgramme } from './programme.js';
import { copied, earlier, fit, row, taken } from './groupTimetable.js';
import { z } from 'zod';
import { autoSchedule } from './scheduler.js';
import { generateDailySchedulePdf } from './pdf/dailySchedulePdf.js';
import { generateTherapistRotaPdf } from './pdf/therapistRotaPdf.js';
import { generateKitchenSheetPdf } from './pdf/kitchenSheetPdf.js';
import { generateGuestRoomsSheetPdf } from './pdf/guestRoomsSheetPdf.js';
import { PDFDocument as PDFLib } from 'pdf-lib';
import { generateRecordsPdf } from './pdf/recordsPdf.js';
import { renderDischarge } from './pdf/dischargePdf.js';
import { dischargeOf, saveDischarge } from './discharge.js';
import { staffWeek } from './staffWeek.js';
import { linkLapsed, newLinkToken, openAlerts, whoToTell } from './links.js';
import { beforeConsultation, findConflict, HAPPENING, loadDay, nearestFreeTime, oncePerCourse, softWarnings, staffDay, fullFrom, type Action } from './appointmentGuard.js';
import { moveOffClosedDays, replanRoomDay, replanStaffDay, restPatientDay, lighterChoices, lightenDay, acceptPlan, applyPlan, undoReplan, type Pin } from './replan.js';
import { randomUUID } from 'node:crypto';
import { applyCourseDiet, courseDiet, planDiet, dietTimeline, restoreDiet, startDietFrom, extendDiet, shiftDiet } from './patientDiet.js';
import { checkDay, headlineFor, planRange, rowOptions } from './dayCheck.js';
import { printStreak } from './printStreak.js';
import { centreClock, eventClashes, eventHitsDay, outsideHours, type EventRow, NO_TREATMENTS } from './availability.js';
import { loadDietsForDay } from './dietResolution.js';
import { bookingOptions, bookingSuggestions, bookingWho, cardChoices, freeHours, LONGEST_PLAN, nextConsultations, notStaying, planNextWeek, therapyFacts, whyNoConsultation, whyNoTime } from './cardChoices.js';
import { BOOKED_PLAN, chosenPlan, starterCourses } from './starters.js';
import { historyOf } from './history.js';
import { patientMatches } from './patientMatch.js';
import { searchOut, searchPatients, searchTreatments } from './search.js';
import { residentDay } from './residentDay.js';
import { changeLog } from './changeLog.js';
import { kindOf } from './kinds/index.js';
import { requireAdmin } from './settings.js';
import { attentionFor, changesSchema } from './attention.js';
import { indiaHolidays } from './indiaHolidays.js';
import { firstFreeRoom, guestRoomRefusal, guestRoomsFor, lockStays, moveRooms, nightsEnd, ownStayOverlap, roomOn, strangerRoommates } from './guestRooms.js';
import { checkResidentRows, patientSchema, staySchema } from './residentImport.js';
import { couldBe } from './prescription.js';
import { bareJpeg, isPdf, listIn, MAX_PAGES, oneAtATime, pagesOf, paperIn, passportIn, readable } from './readPicture.js';
import { inWords } from './words.js';

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5433/ayurcalm_dev?schema=public';
}

const prismaGlobal = (globalThis as unknown as { __prisma?: PrismaClient }).__prisma;
export const prisma = prismaGlobal ?? new PrismaClient({
  datasources: { db: { url: process.env.DATABASE_URL } },
  log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
});
(globalThis as unknown as { __prisma?: PrismaClient }).__prisma = prisma;

export const app = Router();

// Enhanced Health Check with timeout and detailed status
app.get('/health', async (_req: Request, res: Response) => {
  const healthCheck: Record<string, unknown> = {
    ok: true,
    timestamp: new Date().toISOString(),
    service: 'ayurcalm-api',
    checks: {} as Record<string, unknown>,
  };

  // Database health with timeout
  try {
    const dbCheck = await Promise.race([
      prisma.$queryRaw`SELECT 1 as health`.then(() => ({ ok: true })),
      new Promise<{ ok: false; error: string }>((_, reject) =>
        setTimeout(() => reject(new Error('Database health check timeout')), 3000)
      ),
    ]);
    (healthCheck.checks as Record<string, unknown>).database = dbCheck;
  } catch (e) {
    healthCheck.ok = false;
    (healthCheck.checks as Record<string, unknown>).database = {
      ok: false,
      error: e instanceof Error ? e.message : 'Unknown error',
    };
  }

  // Memory check
  const memUsage = process.memoryUsage();
  const memCheck = {
    ok: memUsage.heapUsed < 1024 * 1024 * 1024, // < 1GB
    heapUsedMB: Math.round(memUsage.heapUsed / 1024 / 1024),
    heapTotalMB: Math.round(memUsage.heapTotal / 1024 / 1024),
  };
  (healthCheck.checks as Record<string, unknown>).memory = memCheck;
  if (!memCheck.ok) healthCheck.ok = false;

  // Uptime
  (healthCheck as Record<string, unknown>).uptime = process.uptime();

  const statusCode = healthCheck.ok ? 200 : 503;
  res.status(statusCode).json(healthCheck);
});

// Client error capture and fetch. The row is the caller's, whatever the body says (#826).
const short = z.string().max(500).optional();
const clientErrorSchema = z.object({
  message: z.string().max(2000), url: short, user_agent: short, platform: short, language: short, kind: short, time: short, connection: short,
  online: z.boolean().optional(),
  screen: z.object({ width: z.number().optional(), height: z.number().optional() }).optional(),
  viewport: z.object({ width: z.number().optional(), height: z.number().optional() }).optional(),
}).strip();
app.post('/client-errors', async (req: Request, res: Response) => {
  const payload = clientErrorSchema.parse(req.body);
  await prisma.auditLog.create({ data: {
    admin_id: req.user!.id, action: 'client_error', entity_type: 'client', entity_id: 'web',
    old_value: payload, new_value: Prisma.JsonNull,
  } });
  res.status(204).end();
});

app.get('/client-errors', async (req: Request, res: Response) => {
  try {
    const since = req.query.since ? new Date(String(req.query.since)) : new Date(Date.now() - 24 * 60 * 60 * 1000);
    const list = await prisma.auditLog.findMany({
      where: { action: 'client_error', timestamp: { gte: since } },
      orderBy: { timestamp: 'desc' },
      take: 500,
    });
    res.json(list);
  } catch (e) {
    res.status(500).json({ error: 'client error fetch failed' });
  }
});

app.get('/client-errors/summary', async (req: Request, res: Response) => {
  try {
    const since = req.query.since ? new Date(String(req.query.since)) : new Date(Date.now() - 24 * 60 * 60 * 1000);
    const until = req.query.until ? new Date(String(req.query.until)) : new Date();
    const list = await prisma.auditLog.findMany({
      where: { action: 'client_error', timestamp: { gte: since, lte: until } },
      orderBy: { timestamp: 'desc' },
      take: 1000,
    });
    const groups = new Map<string, { count: number; latest: string; sample: any }>();
    for (const item of list) {
      const payload = (item.old_value as any) || {};
      const key = String(payload.message || 'unknown');
      const g = groups.get(key) || { count: 0, latest: item.timestamp.toISOString(), sample: payload };
      g.count++;
      if (new Date(item.timestamp).toISOString() > g.latest) g.latest = new Date(item.timestamp).toISOString();
      groups.set(key, g);
    }
    res.json(Array.from(groups.entries()).map(([message, info]) => ({ message, count: info.count, latest: info.latest, sample: info.sample })));
  } catch (e) {
    res.status(500).json({ error: 'client error summary failed' });
  }
});

// Staff. A doctor's qualification, registration and signature print on the discharge summary.
const doctorFields = {
  qualification: z.string().trim().max(120).nullish(),
  reg_no: z.string().trim().max(60).nullish(),
  signature: z.string().max(400_000).refine((v) => v.startsWith('data:image/'), 'Signature must be an image').nullish(),
};
app.get('/staff', async (_req: Request, res: Response) => {
  const data = await prisma.staff.findMany({ where: { is_active: true } });
  res.json(data);
});

app.post('/staff', async (req: Request, res: Response) => {
  const schema = z.object({
    name: z.string(),
    gender: z.enum(['male', 'female', 'other']),
    specializations: z.array(z.string()).default([]),
    phone: z.string().optional(),
    weekly_schedule: z.record(z.string(), z.any()).default({}),
    role: z.enum(['therapist', 'doctor']).default('therapist'),
    morning_check: z.boolean().optional(),
    ...doctorFields,
  });
  const body = schema.parse(req.body);
  // A doctor gives consultations and nothing else, whatever the form sent.
  if (body.role === 'doctor') body.specializations = (await prisma.therapy.findMany({ where: { is_consultation: true }, select: { id: true } })).map((t) => t.id);
  const s = await prisma.staff.create({ data: { ...body, name: body.name.trim(), is_active: true } });
  res.status(201).json(s);
});

app.put('/staff/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  const schema = z.object({
    name: z.string().optional(),
    gender: z.enum(['male', 'female', 'other']).optional(),
    specializations: z.array(z.string()).optional(),
    phone: z.string().optional(),
    weekly_schedule: z.record(z.string(), z.any()).optional(),
    is_active: z.boolean().optional(),
    role: z.enum(['therapist', 'doctor']).optional(),
    morning_check: z.boolean().optional(),
    ...doctorFields,
  });
  const body = schema.parse(req.body);
  const data = { ...body } as any;
  if (data.name) data.name = String(data.name).trim();
  try {
    const s = await prisma.staff.update({ where: { id }, data });
    res.json(s);
  } catch (e) {
    if ((e as any)?.code === 'P2025') {
      res.status(404).json({ error: 'staff not found' });
    } else {
      res.status(400).json({ error: 'staff update failed' });
    }
  }
});

// What new weekly hours would leave outside them (#380), asked before the save; the guard refuses those slots after it.
app.post('/staff/:id/hours-check', async (req: Request, res: Response) => {
  const { weekly_schedule } = z.object({ weekly_schedule: z.record(z.string(), z.any()) }).parse(req.body);
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const clock = centreClock(settings?.timezone || 'Asia/Kolkata');
  const id = req.params.id;
  const ahead = await prisma.appointment.findMany({
    where: { OR: [{ staff_id: id }, { co_staff_ids: { has: id } }], status: { in: ['pending', 'confirmed'] }, scheduled_date: { gte: new Date(`${clock.date}T00:00:00.000Z`) } },
    orderBy: [{ scheduled_date: 'asc' }, { start_time: 'asc' }],
    include: { Patient: { select: { name: true } }, Therapy: { select: { name: true } } },
  });
  res.json({ outside: outsideHours(weekly_schedule, ahead.filter((a) => a.scheduled_date.toISOString().slice(0, 10) > clock.date || a.start_time >= clock.time))
    .map((a) => ({ date: a.scheduled_date.toISOString().slice(0, 10), start_time: a.start_time, patient_name: a.Patient?.name ?? '', therapy_name: a.Therapy?.name ?? '' })) });
});

// Deleting someone or something takes its treatments from today on; done ones
// stay on the patient's record and the printed history (#567).
async function fromToday() {
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  return { gte: new Date(`${centreClock(settings?.timezone || 'Asia/Kolkata').date}T00:00:00.000Z`) };
}

// A therapist who leaves hands their coming treatments to the others first, through
// the planner leave uses (#1080): they come off the list before it runs, so it cannot
// hand anything back. What finds nobody is left unassigned for What needs you.
app.delete('/staff/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  const ahead = await fromToday();
  await prisma.staff.update({ where: { id }, data: { is_active: false } });
  await prisma.timeOff.deleteMany({ where: { entity_type: 'staff', entity_id: id } });
  const days = await prisma.appointment.findMany({
    where: { OR: [{ staff_id: id }, { co_staff_ids: { has: id } }], scheduled_date: ahead, status: { in: ['pending', 'confirmed'] } },
    distinct: ['scheduled_date'], select: { scheduled_date: true }, orderBy: { scheduled_date: 'asc' },
  });
  let moved = 0;
  const stuck: string[] = [];
  const left: { date: string; start_time: string; patient_name: string; therapy_name: string }[] = [];
  for (const { scheduled_date } of days) {
    const r = await replanStaffDay(id, scheduled_date, prisma, { apply: true });
    moved += r.moved.length;
    // A question the plan would ask about leave has one answer here: their therapist is not coming back.
    for (const m of r.proposed) {
      const done = await acceptPlan([{ appointment_id: m.appointment_id, staff_id: m.to.staff_id, co_staff_ids: m.to.co_staff_ids, room_id: m.to.room_id, start_time: m.to.start_time, date: m.to.date }], prisma);
      if ('batch_id' in done) moved++;
      else {
        stuck.push(m.appointment_id);
        left.push({ date: r.date, start_time: m.from.start_time, patient_name: m.patient_name, therapy_name: m.therapy_name });
      }
    }
    left.push(...r.unplaced.map((u) => ({ date: r.date, start_time: u.start_time, patient_name: u.patient_name, therapy_name: u.therapy_name })));
  }
  if (stuck.length) {
    await prisma.appointment.updateMany({ where: { id: { in: stuck }, staff_id: id }, data: { staff_id: null } });
    await prisma.$executeRaw`UPDATE "Appointment" SET "co_staff_ids" = array_remove("co_staff_ids", ${id}) WHERE "id" = ANY(${stuck})`;
  }
  res.json({ moved, left });
});

// Rooms
app.get('/rooms', async (_req: Request, res: Response) => {
  const data = await prisma.therapyRoom.findMany({ where: { is_active: true } });
  res.json(data);
});

app.post('/rooms', async (req: Request, res: Response) => {
  const schema = z.object({
    name: z.string(),
    amenities: z.array(z.string()).default([]),
    weekly_schedule: z.record(z.string(), z.any()).default({}),
  });
  const body = schema.parse(req.body);
  const r = await prisma.therapyRoom.create({ data: { ...body, is_active: true } });
  res.status(201).json(r);
});

app.put('/rooms/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  const schema = z.object({
    name: z.string().optional(),
    amenities: z.array(z.string()).optional(),
    weekly_schedule: z.record(z.string(), z.any()).optional(),
    is_active: z.boolean().optional(),
  });
  const body = schema.parse(req.body);
  const r = await prisma.therapyRoom.update({ where: { id }, data: body });
  res.json(r);
});

app.delete('/rooms/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  try {
    // A deleted room used to take its coming treatments with it (#1304). Taking it out of use moves them first.
    const coming = await prisma.appointment.count({ where: { room_id: id, scheduled_date: await fromToday(), status: { in: ['pending', 'confirmed'] } } });
    if (coming) return res.status(409).json({ error: `${coming} treatment${coming === 1 ? ' is' : 's are'} booked in this room from today. Take the room out of use for those days first, which moves them, then delete it.` });
    await prisma.$transaction(async (tx) => {
      await tx.timeOff.deleteMany({ where: { entity_type: 'room', entity_id: id } });
      await tx.therapyRoom.update({ where: { id }, data: { is_active: false } });
    });
    res.status(204).end();
  } catch (e) {
    res.status(500).json({ error: 'Delete failed' });
  }
});

// Therapies
app.get('/therapies', async (_req: Request, res: Response) => {
  const data = await prisma.therapy.findMany({ where: { is_active: true } });
  res.json(data);
});

app.post('/therapies', async (req: Request, res: Response) => {
  const schema = z.object({
    name: z.string(),
    required_amenities: z.array(z.string()).default([]),
    duration_minutes: z.number().int().positive(),
    requires_gender_match: z.boolean().default(false),
    staff_required: z.number().int().min(1).max(6).default(1),
    description: z.string().optional(),
    is_consultation: z.boolean().default(false),
    once_per_course: z.boolean().default(false),
    is_purification: z.boolean().default(false),
    before_purification: z.boolean().default(false),
    products: z.array(z.string().max(100)).max(20).default([]),
    checklist: z.array(z.object({ text: z.string().trim().min(1).max(100), required: z.boolean() })).max(20).default([]),
    vitals: z.array(z.string().trim().min(1).max(30)).max(10).default(["bp"]),
  });
  const body = schema.parse(req.body);
  const t = await prisma.therapy.create({ data: body });
  res.status(201).json(t);
});

// The standard library (#219), each marked if the centre already has one of
// that name, so Therapies → Add from library offers only what is missing.
app.get('/therapy-library', async (_req: Request, res: Response) => {
  const [active, settings] = await Promise.all([prisma.therapy.findMany({ where: { is_active: true }, select: { name: true } }), prisma.settings.findUnique({ where: { id: 'singleton' } })]);
  const have = new Set(active.map((t) => t.name.toLowerCase()));
  const { common, therapies } = kindOf(settings?.centre_kind);
  const rank = (n: string) => { const i = common.indexOf(n); return i < 0 ? common.length : i; };
  res.json([...therapies].sort((a, b) => rank(a.name) - rank(b.name)).map((t) => ({ ...t, common: common.includes(t.name), added: have.has(t.name.toLowerCase()) })));
});

// Imports the ticked library therapies as the admin edited them. A name the
// centre already has is skipped rather than duplicated.
app.post('/therapies/import', requireAdmin, async (req: Request, res: Response) => {
  const { items } = z.object({ items: z.array(z.object({
    name: z.string().trim().min(1).max(100),
    description: z.string().max(500).optional(),
    duration_minutes: z.number().int().min(5).max(480),
    staff_required: z.number().int().min(1).max(6).default(1),
    required_amenities: z.array(z.string()).default([]),
    products: z.array(z.string().max(100)).max(20).default([]),
    checklist: z.array(z.object({ text: z.string().trim().min(1).max(100), required: z.boolean() })).max(20).default([]),
    vitals: z.array(z.string().trim().min(1).max(30)).max(10).default(["bp"]),
    requires_gender_match: z.boolean().default(false),
    is_consultation: z.boolean().default(false),
    once_per_course: z.boolean().default(false),
    is_purification: z.boolean().default(false),
    before_purification: z.boolean().default(false),
  })).min(1).max(100) }).parse(req.body);
  const have = new Set((await prisma.therapy.findMany({ where: { is_active: true }, select: { name: true } })).map((t) => t.name.toLowerCase()));
  const fresh = items.filter((t) => !have.has(t.name.toLowerCase()));
  const created = await prisma.$transaction(fresh.map((data) => prisma.therapy.create({ data })));
  res.status(201).json({ created: created.length, skipped: items.length - fresh.length });
});

app.put('/therapies/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  const schema = z.object({
    name: z.string().optional(),
    required_amenities: z.array(z.string()).optional(),
    duration_minutes: z.number().int().positive().optional(),
    requires_gender_match: z.boolean().optional(),
    staff_required: z.number().int().min(1).max(6).optional(),
    description: z.string().optional(),
    is_consultation: z.boolean().optional(),
    once_per_course: z.boolean().optional(),
    is_purification: z.boolean().optional(),
    before_purification: z.boolean().optional(),
    products: z.array(z.string().max(100)).max(20).optional(),
    checklist: z.array(z.object({ text: z.string().trim().min(1).max(100), required: z.boolean() })).max(20).optional(),
    vitals: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
    booked: z.enum(['change', 'keep']).optional(),
  });
  const { booked, ...body } = schema.parse(req.body);
  // A new length asks about the treatments already booked at the old one (#1079):
  // the admin chooses, and a clash it makes is shown by the day check, not refused.
  const old = await prisma.therapy.findUniqueOrThrow({ where: { id } });
  const ahead = { therapy_id: id, duration_minutes: old.duration_minutes, status: { in: ['pending', 'confirmed'] as Prisma.EnumAppointmentStatusFilter['in'] }, scheduled_date: await fromToday() };
  if (body.duration_minutes !== undefined && body.duration_minutes !== old.duration_minutes && !booked) {
    const count = await prisma.appointment.count({ where: ahead });
    if (count) { res.status(409).json({ reason: 'ASK_BOOKED', count, message: `${count} booked at ${old.duration_minutes} min.` }); return; }
  }
  const t = await prisma.$transaction(async (tx) => {
    if (booked === 'change' && body.duration_minutes !== undefined) await tx.appointment.updateMany({ where: ahead, data: { duration_minutes: body.duration_minutes } });
    return tx.therapy.update({ where: { id }, data: body });
  });
  res.json(t);
});

app.delete('/therapies/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  try {
    const ahead = await fromToday();
    await prisma.$transaction(async (tx) => {
      await tx.appointment.deleteMany({ where: { therapy_id: id, scheduled_date: ahead } });
      await tx.timeOff.deleteMany({ where: { entity_type: 'therapy', entity_id: id } });
      const affectedStaff = await tx.staff.findMany({ where: { specializations: { has: id } }, select: { id: true, specializations: true } });
      for (const s of affectedStaff) {
        const nextSpecs = (s.specializations || []).filter((sp) => sp !== id);
        await tx.staff.update({ where: { id: s.id }, data: { specializations: nextSpecs } });
      }
      // A therapy that was given stays, out of use, so its done treatments keep their name.
      if (await tx.appointment.count({ where: { therapy_id: id } })) await tx.therapy.update({ where: { id }, data: { is_active: false } });
      else await tx.therapy.delete({ where: { id } });
    });
    res.status(204).end();
  } catch (e) {
    res.status(500).json({ error: 'Delete failed' });
  }
});

const stayData = (s: z.infer<typeof staySchema>) => {
  const start_date = new Date(`${s.start_date}T00:00:00.000Z`);
  const end_date = new Date(`${s.end_date}T00:00:00.000Z`);
  return { start_date, end_date, duration_days: Math.round((end_date.getTime() - start_date.getTime()) / 86400000) + 1 };
};

// Patients
app.get('/patients', async (req: Request, res: Response) => {
  const residentOn = req.query.resident_on as string | undefined;
  const where: Prisma.PatientWhereInput = { archived_at: null };
  if (residentOn) {
    // Who is actually staying at the centre on that date. The diet tab wants
    // these and not the whole history of everyone who has ever visited.
    const day = new Date(residentOn);
    // The Patients list also shows who arrives in the next days, so a guest added ahead is not lost (#496).
    const soon = Math.min(Number(req.query.arriving_within) || 0, 60);
    where.Stays = { some: { OR: [{ start_date: { lte: day }, end_date: { gte: day } }, ...(soon ? [{ start_date: { gt: day, lte: new Date(day.getTime() + soon * 86400000) } }] : [])] } };
  }
  // Stays come with each resident, newest first: the list, the card and booking
  // all ask when someone is here, and a stay is the only record of that.
  // Each stay names its guest room, so the list can say where a guest sleeps (#1212).
  const data = await prisma.patient.findMany({ where, include: { Stays: { orderBy: { start_date: 'desc' }, include: { GuestRoom: { select: { name: true } } } } } });
  res.json(data);
});

// The Patients search (#285 story 6, #934): by name in any order, phone number, or the diet plan they are on, each with the facts a decision needs.
app.get('/patients/find', async (req: Request, res: Response) => {
  const q = z.object({ q: z.string().trim().min(1).max(100), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.query);
  const day = new Date(`${q.date}T00:00:00.000Z`);
  const [patients, diets] = await Promise.all([prisma.patient.findMany({ include: { Stays: { orderBy: { start_date: 'desc' } } } }), loadDietsForDay(day, prisma)]);
  const found = patients.map((p) => {
    const stay = p.Stays.find((s) => s.start_date <= day && s.end_date >= day);
    return { p, stay, plan: stay ? diets.dietFor(p, false).planName || '' : '' };
  }).filter((x) => patientMatches(x.p, q.q, x.plan)).sort((a, b) => Number(!!b.stay) - Number(!!a.stay) || a.p.name.localeCompare(b.p.name)).slice(0, 40);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  res.json({ patients: found.map(({ p, stay, plan }) => {
    // Stays come newest first, so the next one ahead is the last of those that start after the day.
    const next = p.Stays.filter((s) => s.start_date > day).pop();
    const last = p.Stays.find((s) => s.end_date < day);
    return {
    id: p.id, name: p.name, plan, archived: !!p.archived_at,
    stay: stay ? { start: iso(stay.start_date), end: iso(stay.end_date) } : null,
    // A booked visit ahead is not their last stay (#677): name it as an arrival.
    next_start: stay ? null : next ? iso(next.start_date) : null,
    last_end: stay ? null : last ? iso(last.end_date) : null,
  }; }) });
});

// Residents from a spreadsheet, checked before anything is saved (#741, #778).
app.post('/patients/import/check', async (req: Request, res: Response) => {
  const { text } = z.object({ text: z.string().min(1).max(500_000) }).parse(req.body);
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  res.json(checkResidentRows(text, centreClock(settings?.timezone || 'Asia/Kolkata').date));
});

// A passport or a printed list, read here and never kept (#1426). Saves nothing, says nothing in the logs.
app.post('/patients/read', async (req: Request, res: Response) => {
  const as = z.enum(['passport', 'list']).parse(req.query.as);
  if (!readable(req.body)) { res.status(400).json({ error: 'Send a photo or a PDF.' }); return; }
  const file = req.body;
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const today = centreClock(settings?.timezone || 'Asia/Kolkata').date;
  const read = await oneAtATime<object>(async () => (as === 'passport' ? { passport: await passportIn(file, today) } : listIn(file, today))).catch(() => undefined);
  if (read === null) { res.status(409).json({ reason: 'BUSY', error: 'Another photo is being read. Try again in a moment.' }); return; }
  if (!read) { res.status(422).json({ error: 'That could not be read.' }); return; }
  res.json(read.done);
});

app.post('/patients', async (req: Request, res: Response) => {
  const body = patientSchema.parse(req.body);
  const data: any = { name: body.name, gender: body.gender, phone: body.phone, email: body.email, emergency_contact: body.emergency_contact, emergency_phone: body.emergency_phone, address: body.address, country: body.country, id_number: body.id_number, visa_number: body.visa_number, visa_valid_until: body.visa_valid_until || null, passport_valid_until: body.passport_valid_until || null, registration_number: body.registration_number, medical_notes: body.medical_notes, food_limits: body.food_limits, preferred_staff_id: body.preferred_staff_id };
  if (body.date_of_birth) data.date_of_birth = new Date(body.date_of_birth);
  // The consultation goes through the same guard as any booking, before anything is saved.
  const visit = body.consultation && body.stay ? body.consultation : null;
  const consult = visit ? await prisma.therapy.findFirst({ where: { is_consultation: true } }) : null;
  if (visit && consult) {
    if (body.stay && (visit.date < body.stay.start_date || visit.date > body.stay.end_date)) { res.status(409).json({ reason: 'NOT_STAYING', message: 'The consultation is outside the stay.' }); return; }
    const day = new Date(`${visit.date}T00:00:00.000Z`);
    const conflict = findConflict({ scheduled_date: day, start_time: visit.start_time, duration_minutes: consult.duration_minutes, staff_id: visit.staff_id, co_staff_ids: [], room_id: visit.room_id, patient_id: '', therapy_id: consult.id }, await loadDay(day, prisma));
    if (conflict) { res.status(409).json(conflict); return; }
  }
  let room = body.guest_room_id && body.stay && body.on_site ? await prisma.guestRoom.findUnique({ where: { id: body.guest_room_id } }) : null;
  // A guest of a group with held rooms (#1196), from the organiser's list, takes the next held room of the type.
  if (!room && body.group_name && body.stay && body.on_site && body.guest_room_id === undefined) {
    const { start_date, end_date } = stayData(body.stay);
    const mine = await prisma.groupHold.findMany({ where: { group_name: body.group_name, start_date: { lte: start_date }, end_date: { gte: end_date } } });
    const others = mine.length ? await guestRoomsFor(prisma, start_date, end_date) : [];
    const id = others.find((r) => r.held?.group === body.group_name && mine.some((h) => h.accommodation_id === r.accommodation_id))?.id;
    room = id ? await prisma.guestRoom.findUnique({ where: { id } }) : null;
  }
  // One save: the resident, their stay, their diet plan and their consultation, or none of them.
  const p = await prisma.$transaction(async (tx) => {
    await lockStays(tx);
    // The same resident sent twice within two minutes is a double tap or a retry on a slow signal (#1198): the first save stands.
    const twin = body.stay && await tx.patient.findFirst({ where: { name: { equals: body.name, mode: 'insensitive' }, created_at: { gte: new Date(Date.now() - 120000) }, Stays: { some: { start_date: stayData(body.stay).start_date } } }, include: { Stays: true } });
    if (twin) return twin;
    if (room && body.stay) {
      const { start_date, end_date } = stayData(body.stay);
      const refused = await guestRoomRefusal(tx, room.id, start_date, end_date, undefined, body.group_name);
      if (refused) return { refused };
    }
    const created = await tx.patient.create({ data });
    if (body.stay) {
      const stay = stayData(body.stay);
      await tx.patientStay.create({ data: { patient_id: created.id, ...stay, on_site: body.on_site, companion: body.companion ?? false, group_name: body.group_name || null, ...(room ? { guest_room_id: room.id, accommodation_id: room.accommodation_id } : {}) } });
      if (visit && consult) await tx.appointment.create({ data: { patient_id: created.id, therapy_id: consult.id, staff_id: visit.staff_id, room_id: visit.room_id, scheduled_date: new Date(`${visit.date}T00:00:00.000Z`), start_time: visit.start_time, duration_minutes: consult.duration_minutes, co_staff_ids: [], session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
      if (body.template_id) await tx.dietPlanSegment.create({ data: { patient_id: created.id, start_date: stay.start_date, end_date: stay.end_date, template_id: body.template_id } });
    }
    return tx.patient.findUnique({ where: { id: created.id }, include: { Stays: true } });
  });
  if (p && 'refused' in p) { res.status(409).json(p.refused); return; }
  const warning = p?.Stays[0]?.guest_room_id ? await strangerRoommates(prisma, p.Stays[0].id) : null;
  res.status(201).json({ ...p, ...(warning ? { warning } : {}) });
});

app.put('/patients/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  const schema = z.object({
    name: z.string().optional(),
    gender: z.enum(['male','female','other']).optional(),
    phone: z.string().optional(),
    email: z.string().optional(),
    date_of_birth: z.string().optional(),
    emergency_contact: z.string().optional(),
    emergency_phone: z.string().optional(),
    address: z.string().optional(),
    country: z.string().optional(),
    id_number: z.string().optional(),
    visa_number: z.string().max(100).nullable().optional(),
    visa_valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).nullable().optional(),
    passport_valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).nullable().optional(),
    registration_number: z.string().optional(),
    medical_notes: z.string().optional(),
    medication: z.string().max(2000).nullable().optional(),
    food_limits: z.string().max(500).nullable().optional(),
    before_treatment: z.string().max(2000).nullable().optional(),
    after_treatment: z.string().max(2000).nullable().optional(),
    preferred_staff_id: z.string().uuid().nullable().optional(),
    doctor_plan: z.string().max(4000).nullable().optional(),
    /** What the doctor ruled out (#1254); null clears both. */
    treatment_limits: z.object({
      rest_days: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), why: z.string().trim().max(80).optional() })).max(60).default([]),
      not_for: z.array(z.object({ therapy_id: z.string().uuid(), name: z.string().max(80).optional(), why: z.string().trim().max(80).optional() })).max(40).default([]),
    }).nullable().optional(),
  });
  const body = schema.parse(req.body);
  const data: any = { ...body, ...(body.treatment_limits === null ? { treatment_limits: Prisma.DbNull } : {}) };
  if (data.visa_valid_until === '') data.visa_valid_until = null;
  if (data.passport_valid_until === '') data.passport_valid_until = null;
  if (body.date_of_birth !== undefined) data.date_of_birth = body.date_of_birth ? new Date(body.date_of_birth) : null;
  const prev = await prisma.patient.findUnique({ where: { id } });
  const p = await prisma.patient.update({ where: { id }, data });
  try {
    await prisma.auditLog.create({ data: { admin_id: 'admin', action: 'update', entity_type: 'patient', entity_id: id, old_value: prev as any, new_value: p as any } });
  } catch {}
  res.json(p);
});

// A given or past treatment, or a discharge summary: what must never be erased (#1355, #1362).
async function hasRecord(id: string, today: { gte: Date }) {
  const [given, discharged] = await Promise.all([
    prisma.appointment.count({ where: { patient_id: id, OR: [{ status: 'completed' }, { scheduled_date: { lt: today.gte } }] } }),
    prisma.patientStay.count({ where: { patient_id: id, discharge: { not: Prisma.DbNull } } }),
  ]);
  return given + discharged > 0;
}

// Only Undo just after adding someone calls this (#1355): a patient with a record
// is never erased, since the audit log keeps only the patient row.
app.delete('/patients/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  const patient = await prisma.patient.findUnique({ where: { id }, select: { created_at: true } });
  if (!patient) return res.status(404).json({ error: inWords('Patient not found') });
  if (Date.now() - patient.created_at.getTime() > 10 * 60_000 || await hasRecord(id, await fromToday())) {
    return res.status(409).json({ error: inWords('This patient has a record now and cannot be removed.') });
  }
  await prisma.$transaction(async (tx) => {
    const prev = await tx.patient.findUnique({ where: { id } });
    await tx.appointment.deleteMany({ where: { patient_id: id } });
    await tx.dietPlan.deleteMany({ where: { patient_id: id } });
    await tx.dietPlanSegment.deleteMany({ where: { patient_id: id } });
    await tx.patientStay.deleteMany({ where: { patient_id: id } });
    await tx.timeOff.deleteMany({ where: { entity_type: 'patient', entity_id: id } });
    await tx.patient.delete({ where: { id } });
    try {
      await tx.auditLog.create({ data: { admin_id: 'admin', action: 'delete', entity_type: 'patient', entity_id: id, old_value: prev as any, new_value: Prisma.JsonNull } });
    } catch {}
  });
  res.status(204).end();
});

// Remove from the card (#1362): someone with nothing on record is deleted; anyone
// with a given treatment or a discharge summary is archived, keeping the record.
// Archiving takes their coming treatments and cuts their stay at yesterday, so the
// day, the sheets and the rooms stop counting them; Restore brings back only the name.
app.post('/patients/:id/remove', requireAdmin, async (req: Request, res: Response) => {
  const { check } = z.object({ check: z.boolean().optional() }).parse(req.body ?? {});
  const id = String(req.params.id);
  const patient = await prisma.patient.findUnique({ where: { id } });
  if (!patient) return res.status(404).json({ error: inWords('Patient not found') });
  const today = await fromToday();
  const [kept, ahead] = await Promise.all([
    hasRecord(id, today),
    prisma.appointment.count({ where: { patient_id: id, scheduled_date: today, status: { not: 'completed' } } }),
  ]);
  const will = kept ? 'archive' : 'delete';
  if (check) return res.json({ will, ahead });
  const yesterday = new Date(today.gte.getTime() - 86400000);
  await prisma.$transaction(async (tx) => {
    if (will === 'delete') {
      await tx.appointment.deleteMany({ where: { patient_id: id } });
      await tx.dietPlan.deleteMany({ where: { patient_id: id } });
      await tx.dietPlanSegment.deleteMany({ where: { patient_id: id } });
      await tx.patientStay.deleteMany({ where: { patient_id: id } });
      await tx.timeOff.deleteMany({ where: { entity_type: 'patient', entity_id: id } });
      await tx.patient.delete({ where: { id } });
    } else {
      await tx.appointment.deleteMany({ where: { patient_id: id, scheduled_date: today, status: { not: 'completed' } } });
      await tx.patientStay.deleteMany({ where: { patient_id: id, start_date: today, discharge: { equals: Prisma.DbNull } } });
      await tx.patientStay.updateMany({ where: { patient_id: id, start_date: { lt: today.gte }, end_date: today }, data: { end_date: yesterday } });
      await tx.patient.update({ where: { id }, data: { archived_at: new Date() } });
    }
    await tx.auditLog.create({ data: { admin_id: 'admin', action: will, entity_type: 'patient', entity_id: id, old_value: patient as any, new_value: Prisma.JsonNull } });
  });
  res.json({ done: will });
});

app.post('/patients/:id/restore', requireAdmin, async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const { count } = await prisma.patient.updateMany({ where: { id, archived_at: { not: null } }, data: { archived_at: null } });
  if (!count) return res.status(404).json({ error: inWords('No removed patient by that id') });
  res.status(204).end();
});

// The Log (#130): the last month's changes, newest first.
app.get('/log', async (req: Request, res: Response) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 90);
  res.json({ entries: await changeLog(days, prisma) });
});

// The resident card (#63): the stay, today's treatments and meals.
app.get('/patients/:id/day', async (req: Request, res: Response) => {
  const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.date);
  const out = await residentDay(String(req.params.id), date, prisma);
  if (!out) { res.status(404).json({ error: inWords('Patient not found') }); return; }
  // Which pages there are is the admin's to know, like the pages themselves (#1428).
  const prescriptions = req.user?.role === 'admin' ? await prisma.prescriptionPage.count({ where: { patient_id: out.id, stay_id: (out.stay ?? out.coming)?.id ?? '' } }) : undefined;
  res.json({ ...out, prescriptions });
});

// Arrival (#219): the first reading, what they came about, tests asked for.
app.patch('/patients/:id/stays/:stayId/arrival', async (req: Request, res: Response) => {
  const text = z.string().max(2000).nullable().optional();
  const body = z.object({ vitals: text, concerns: text, tests: text }).parse(req.body);
  const stay = await prisma.patientStay.findFirst({ where: { id: String(req.params.stayId), patient_id: String(req.params.id) } });
  if (!stay) { res.status(404).json({ error: 'Stay not found' }); return; }
  res.json(await prisma.patientStay.update({ where: { id: stay.id }, data: body }));
});

// The follow-up after discharge (#487): the admin marks it done, or takes that back.
app.patch('/patients/:id/stays/:stayId/follow-up', async (req: Request, res: Response) => {
  const { done } = z.object({ done: z.boolean() }).parse(req.body);
  const stay = await prisma.patientStay.findFirst({ where: { id: String(req.params.stayId), patient_id: String(req.params.id) } });
  if (!stay) { res.status(404).json({ error: 'Stay not found' }); return; }
  res.json(await prisma.patientStay.update({ where: { id: stay.id }, data: { follow_up_done: done ? new Date() : null } }));
});

// Form C (#415): the admin marks it filed with the FRRO, or takes that back.
app.patch('/patients/:id/stays/:stayId/form-c', async (req: Request, res: Response) => {
  const { filed } = z.object({ filed: z.boolean() }).parse(req.body);
  const stay = await prisma.patientStay.findFirst({ where: { id: String(req.params.stayId), patient_id: String(req.params.id) } });
  if (!stay) { res.status(404).json({ error: 'Stay not found' }); return; }
  res.json(await prisma.patientStay.update({ where: { id: stay.id }, data: { form_c_filed: filed ? new Date() : null, form_c_end: filed ? stay.end_date : null } }));
});

// Departure: the discharge summary (#194). The doctor writes it from their link
// too; the admin's save may mark it final, which closes it to the link.
const stayOf = (req: Request) => prisma.patientStay.findFirst({ where: { id: String(req.params.stayId), patient_id: String(req.params.id) } });
app.get('/patients/:id/stays/:stayId/discharge', async (req: Request, res: Response) => {
  if (!(await stayOf(req))) { res.status(404).json({ error: 'Stay not found' }); return; }
  res.json(await dischargeOf(String(req.params.stayId), prisma));
});
app.put('/patients/:id/stays/:stayId/discharge', async (req: Request, res: Response) => {
  if (!(await stayOf(req))) { res.status(404).json({ error: 'Stay not found' }); return; }
  await saveDischarge(String(req.params.stayId), req.body, 'admin', prisma);
  res.json(await dischargeOf(String(req.params.stayId), prisma));
});
app.get('/patients/:id/stays/:stayId/discharge-pdf', async (req: Request, res: Response) => {
  const out = (await stayOf(req)) && (await renderDischarge(String(req.params.stayId), prisma));
  if (!out) { res.status(404).json({ error: 'Stay not found' }); return; }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(out.filename)}"`);
  res.send(out.pdf);
});

app.get('/patients/:id/stays', async (req: Request, res: Response) => {
  const id = req.params.id;
  const stays = await prisma.patientStay.findMany({ where: { patient_id: id }, orderBy: { start_date: 'desc' } });
  res.json(stays);
});

app.post('/patients/:id/stays', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  // A returning guest's New stay starts on their last package (#437) and, like a new patient, in a first consultation (#575).
  const { package_id, guest_room_id, consultation } = z.object({ package_id: z.string().uuid().nullish(), guest_room_id: z.string().uuid().nullish(), consultation: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), start_time: z.string().regex(/^\d\d:\d\d$/), staff_id: z.string().uuid(), room_id: z.string().uuid() }).optional() }).parse(req.body);
  const dates = staySchema.parse(req.body);
  // A stay that has already ended is more often a year typed wrong than a stay being recorded late (#1252): asked once.
  const tz = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  if (dates.end_date < centreClock(tz).date && req.body?.confirm !== true) {
    const said = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    res.status(409).json({ soft: true, reason: 'STAY_IN_PAST', message: `This stay is in the past: ${said(dates.start_date)} to ${said(dates.end_date)}. Save anyway?`, actions: [{ kind: 'book_anyway', label: 'Save anyway' }] });
    return;
  }
  const stay = stayData(dates);
  const consult = consultation ? await prisma.therapy.findFirst({ where: { is_consultation: true } }) : null;
  if (consultation && consult) {
    if (consultation.date < dates.start_date || consultation.date > dates.end_date) { res.status(409).json({ reason: 'NOT_STAYING', message: 'The consultation is outside the stay.' }); return; }
    const day = new Date(`${consultation.date}T00:00:00.000Z`);
    const conflict = findConflict({ scheduled_date: day, start_time: consultation.start_time, duration_minutes: consult.duration_minutes, staff_id: consultation.staff_id, co_staff_ids: [], room_id: consultation.room_id, patient_id: '', therapy_id: consult.id }, await loadDay(day, prisma));
    if (conflict) { res.status(409).json(conflict); return; }
  }
  // A returning guest gets a fresh link, so the lapsed one forwarded last time stays dead (#827).
  const lapsed = await linkLapsed(id, prisma);
  const created = await prisma.$transaction(async (tx) => {
    await lockStays(tx);
    const overlap = await ownStayOverlap(tx, id, stay.start_date, stay.end_date);
    if (overlap) return { refused: overlap };
    // The room is given in the same save as the stay (#1190), checked like a new resident's.
    const room = guest_room_id ? await tx.guestRoom.findUnique({ where: { id: guest_room_id } }) : null;
    const refused = room && await guestRoomRefusal(tx, room.id, stay.start_date, stay.end_date);
    if (refused) return { refused };
    if (lapsed) await tx.patient.update({ where: { id }, data: { link_token: null } });
    const made = await tx.patientStay.create({ data: { patient_id: id, package_id: package_id ?? null, ...stay, ...(room ? { guest_room_id: room.id, accommodation_id: room.accommodation_id } : {}) } });
    if (consultation && consult) await tx.appointment.create({ data: { patient_id: id, therapy_id: consult.id, staff_id: consultation.staff_id, room_id: consultation.room_id, scheduled_date: new Date(`${consultation.date}T00:00:00.000Z`), start_time: consultation.start_time, duration_minutes: consult.duration_minutes, co_staff_ids: [], session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
    return made;
  });
  if ('refused' in created) { res.status(409).json(created.refused); return; }
  res.status(201).json(created);
});

/** What a change to a stay would leave behind: the treatments booked after it now ends. Only this stay's own. */
async function leftOverAfter(patientId: string, stay: { end_date: Date }, newEnd: Date) {
  if (newEnd >= stay.end_date) return [];
  const later = await prisma.patientStay.findFirst({ where: { patient_id: patientId, start_date: { gt: stay.end_date } }, orderBy: { start_date: 'asc' } });
  return prisma.appointment.findMany({
    where: { patient_id: patientId, ...HAPPENING, scheduled_date: { gt: newEnd, ...(later ? { lt: later.start_date } : {}) } },
    include: { Therapy: { select: { name: true } } },
    orderBy: [{ scheduled_date: 'asc' }, { start_time: 'asc' }],
  });
}

// The consequence line before Save (#285 story 10): what a shortened stay would cancel.
app.get('/patients/:id/stays/:stayId/preview', async (req: Request, res: Response) => {
  const stay = await stayOf(req);
  if (!stay) { res.status(404).json({ error: 'Stay not found' }); return; }
  const q = z.object({ end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
  const [from, to] = [q.start_date ? new Date(`${q.start_date}T00:00:00.000Z`) : stay.start_date, new Date(`${q.end_date}T00:00:00.000Z`)];
  const cancels = await leftOverAfter(stay.patient_id, stay, to);
  // New dates re-check the guest room (#456): taken on a night, it says so and names the room the save moves them to.
  // The same nights the save checks (#1214): after a move, only the nights in the current room.
  const earlier = await prisma.earlierGuestRoom.findMany({ where: { stay_id: stay.id } });
  const moved = earlier.reduce((m, e) => (e.until > m ? e.until : m), from);
  const refused = stay.guest_room_id && stay.on_site ? await guestRoomRefusal(prisma, stay.guest_room_id, moved, to, stay.id) : null;
  const room = refused && stay.guest_room_id ? await prisma.guestRoom.findUnique({ where: { id: stay.guest_room_id } }) : null;
  // The move runs from the first night the room is taken (#1192), never from a night already slept, so the nights before stay where they are.
  const here = refused && stay.guest_room_id ? (await guestRoomsFor(prisma, moved, to, stay.id)).find((r) => r.id === stay.guest_room_id) : null;
  const tz = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  const first = [here?.full_on?.date, here?.out?.date].filter(Boolean).sort()[0];
  const today = centreClock(tz).date;
  const move_from = first ? (first < today ? today : first) : moved.toISOString().slice(0, 10);
  const since = new Date(`${move_from}T00:00:00.000Z`);
  const move_to = refused ? (await firstFreeRoom(prisma, since, to, room?.accommodation_id, stay.id)) ?? (await firstFreeRoom(prisma, since, to, null, stay.id)) : null;
  // Arriving later (#1193): what is booked before the new arrival, so the sheet can ask what happens to it.
  const missed = from > stay.start_date ? await prisma.appointment.count({ where: { patient_id: stay.patient_id, ...HAPPENING, scheduled_date: { gte: stay.start_date, lt: from } } }) : 0;
  res.json({
    missed,
    cancels: cancels.map((a) => ({ id: a.id, date: a.scheduled_date.toISOString().slice(0, 10), start_time: a.start_time, therapy_name: a.Therapy.name })),
    room: refused ? { taken: refused.message.slice(0, refused.message.indexOf('.') + 1), move_to: move_to && { id: move_to.id, name: move_to.name, type: move_to.type }, move_from } : null,
  });
});

class RoomRefused extends Error { constructor(public why: object) { super('room refused'); } }
const CHANGED_SINCE = { reason: 'CHANGED_SINCE', message: 'It was changed since, on another phone or link.' };
const stayExtras = z.object({
  package_id: z.string().uuid().nullable().optional(),
  accommodation_id: z.string().uuid().nullable().optional(),
  /** A companion takes no treatments (#1195). */
  companion: z.boolean().optional(),
  /** Every bed of the room for this guest (#1253). */
  whole_room: z.boolean().optional(),
  /** The group the stay belongs to (#1196); empty takes it out. */
  group_name: z.string().trim().max(60).nullable().optional(),
  /** Late checkout (#1200); null clears it. */
  leaving_time: z.string().regex(/^\d\d:\d\d$/).nullable().optional(),
  arriving_time: z.string().regex(/^\d\d:\d\d$/).nullable().optional(),
  /** The guest room (#456); it sets the accommodation to the room's type. */
  guest_room_id: z.string().uuid().nullable().optional(),
  /** The first night in the new room (#1164); a stay already under way moves from the centre's today, a stay not yet begun for every night. */
  move_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /**
   * Arriving days later (#1193): 'cancel' cancels the treatments before the new arrival, "arrived late";
   * 'shift' moves every treatment of the stay later by the same days (the dates sent already moved the leaving day).
   */
  late: z.enum(['cancel', 'shift']).optional(),
  /** Mark the treatments left after a shortened stay cancelled, "stay shortened", as one batch with one Undo. */
  cancel_after: z.boolean().optional(),
  /** Undo puts the rooms back exactly (#1184): the room and the earlier rooms the save's answer gave as `rooms_before`. */
  restore_rooms: z.object({ guest_room_id: z.string().uuid().nullable(), earlier: z.array(z.object({ guest_room_id: z.string().uuid(), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })) }).optional(),
  /** Undo sends the stay as its save left it: changed since on another phone, it asks first (#911). */
  if_still: z.object({ start_date: z.string(), end_date: z.string(), package_id: z.string().nullable(), accommodation_id: z.string().nullable(), guest_room_id: z.string().nullable() }).partial().optional(),
});

/**
 * Change a stay: its dates, and the package and accommodation it chose. A stay that now
 * ends sooner can cancel what is booked after it in the same save: Cancel, not Delete, in
 * one batch, so Undo puts the treatments back. Meals follow the dates: the plan that ran
 * to the old leaving date runs to the new one.
 */
app.put('/patients/:id/stays/:stayId', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const stay = await stayOf(req);
  if (!stay) { res.status(404).json({ error: 'Stay not found' }); return; }
  const extras = stayExtras.parse(req.body);
  const now = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : (v as string | null) ?? null);
  if (extras.if_still && Object.entries(extras.if_still).some(([k, v]) => now(stay[k as keyof typeof extras.if_still]) !== v)) { res.status(409).json(CHANGED_SINCE); return; }
  const dates = req.body.start_date || req.body.end_date ? stayData(staySchema.parse(req.body)) : { start_date: stay.start_date, end_date: stay.end_date, duration_days: stay.duration_days };
  // A move mid-stay (#1164) keeps the nights already slept in the rooms they were in; only the nights from the move are checked.
  const earlier = await prisma.earlierGuestRoom.findMany({ where: { stay_id: stay.id } });
  const end = nightsEnd(dates.start_date, dates.end_date);
  // Shortened to end before a move (#1174): the stay ends in the room of its last night, not the one it was to move to.
  const back = extras.restore_rooms;
  const roomId = back ? back.guest_room_id : extras.guest_room_id !== undefined ? extras.guest_room_id : roomOn({ guest_room_id: stay.guest_room_id, EarlierRooms: earlier }, end.getTime() - 86400000);
  const room = roomId ? await prisma.guestRoom.findUnique({ where: { id: roomId } }) : null;
  const moved = extras.guest_room_id !== undefined && roomId !== stay.guest_room_id;
  const tz = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  const from = moved ? new Date(`${extras.move_from ?? centreClock(tz).date}T00:00:00.000Z`) : end;
  const rooms = back ? back.earlier.map((e) => ({ guest_room_id: e.guest_room_id, until: new Date(`${e.until}T00:00:00.000Z`) })) : moveRooms(earlier, stay.guest_room_id, dates.start_date, end, from, roomId);
  const checkFrom = rooms.length ? rooms[rooms.length - 1].until : dates.start_date;
  // Roommates move together (#1191): whoever shares the room on the night of the move goes too, or nobody moves.
  const left_room = roomOn({ guest_room_id: stay.guest_room_id, EarlierRooms: earlier }, from.getTime());
  const mates = moved && !back && left_room && roomId ? (await prisma.patientStay.findMany({
    where: { id: { not: stay.id }, on_site: true, start_date: { lte: from }, end_date: { gt: from }, OR: [{ guest_room_id: left_room }, { EarlierRooms: { some: { guest_room_id: left_room } } }] },
    include: { EarlierRooms: true, Patient: { select: { name: true } } },
  })).filter((m) => {
    // A roommate shares the room with the guest the night before the move too; someone arriving into it that night is the reason for the move, not a roommate.
    const prev = from > dates.start_date ? from.getTime() - 86400000 : from.getTime();
    return roomOn(m, from.getTime()) === left_room && m.start_date.getTime() <= prev && roomOn(m, prev) === roomOn({ guest_room_id: stay.guest_room_id, EarlierRooms: earlier }, prev);
  }) : [];
  const updated = await prisma.$transaction(async (tx) => {
    await lockStays(tx);
    const overlap = await ownStayOverlap(tx, id, dates.start_date, dates.end_date, stay.id);
    if (overlap) return { refused: overlap };
    // A day patient sleeps at home (#1189): no guest room, so no bed taken without a check.
    if (roomId && !stay.on_site && extras.guest_room_id) return { refused: { reason: 'NOT_ON_SITE', message: inWords('A day patient has no guest room. Mark them as staying here first.') } };
    if (roomId && stay.on_site) {
      const refused = await guestRoomRefusal(tx, roomId, checkFrom, dates.end_date, stay.id, extras.group_name === undefined ? stay.group_name : extras.group_name);
      if (refused) return { refused };
      // The whole room (#1253) cannot be taken while someone else sleeps in it on one of those nights.
      if (extras.whole_room ?? stay.whole_room) {
        // The list holds whoever overlaps those days; one leaving on the first of them shares no night.
        const other = (await guestRoomsFor(tx, checkFrom, dates.end_date, stay.id)).find((r) => r.id === roomId)?.guests.find((g) => g.end_date > checkFrom.toISOString().slice(0, 10));
        if (other) return { refused: { reason: 'ROOM_SHARED', message: `${room?.name} already has ${other.name} in it on some of those nights, so it cannot be theirs alone.` } };
      }
    }
    await tx.earlierGuestRoom.deleteMany({ where: { stay_id: stay.id } });
    if (rooms.length) await tx.earlierGuestRoom.createMany({ data: rooms.map((r) => ({ ...r, stay_id: stay.id })) });
    const saved = await tx.patientStay.update({ where: { id: stay.id }, data: {
      ...dates, package_id: extras.package_id, guest_room_id: roomId, companion: extras.companion, whole_room: extras.whole_room, group_name: extras.group_name === undefined ? undefined : extras.group_name || null, leaving_time: extras.leaving_time, arriving_time: extras.arriving_time,
      accommodation_id: roomId !== stay.guest_room_id || extras.guest_room_id ? room?.accommodation_id ?? extras.accommodation_id : extras.accommodation_id,
    } });
    for (const m of mates) {
      const mEnd = nightsEnd(m.start_date, m.end_date);
      const mRooms = moveRooms(m.EarlierRooms, m.guest_room_id, m.start_date, mEnd, from, roomId);
      const refused = await guestRoomRefusal(tx, roomId!, mRooms.length ? mRooms[mRooms.length - 1].until : m.start_date, m.end_date, m.id);
      // Thrown, not returned: the first guest's move is already written in this transaction and must be undone with it.
      if (refused) throw new RoomRefused({ ...refused, message: `${room?.name} has no bed for ${m.Patient.name}, who shares the room and moves too. ${refused.message.slice(refused.message.indexOf('.') + 2)}` });
      await tx.earlierGuestRoom.deleteMany({ where: { stay_id: m.id } });
      if (mRooms.length) await tx.earlierGuestRoom.createMany({ data: mRooms.map((r) => ({ ...r, stay_id: m.id })) });
      await tx.patientStay.update({ where: { id: m.id }, data: { guest_room_id: roomId, accommodation_id: room?.accommodation_id } });
    }
    return saved;
  }).catch((e) => { if (e instanceof RoomRefused) return { refused: e.why }; throw e; });
  if ('refused' in updated) { res.status(409).json(updated.refused); return; }
  const moved_with = mates.map((m) => ({ stay_id: m.id, patient_id: m.patient_id, name: m.Patient.name, rooms_before: { guest_room_id: m.guest_room_id, earlier: m.EarlierRooms.map((e) => ({ guest_room_id: e.guest_room_id, until: e.until.toISOString().slice(0, 10) })) } }));
  const by = Math.round((dates.start_date.getTime() - stay.start_date.getTime()) / 86400000);
  if (by && by === Math.round((dates.end_date.getTime() - stay.end_date.getTime()) / 86400000)) await shiftDiet(id, stay.start_date, stay.end_date, by, prisma);
  else await extendDiet(id, stay.end_date, dates.end_date, prisma);
  const left = await leftOverAfter(id, stay, dates.end_date);
  let batch_id: string | null = null;
  let cancelled = 0;
  let shifted = 0;
  const clashes: string[] = [];
  const later = Math.round((dates.start_date.getTime() - stay.start_date.getTime()) / 86400000);
  if (extras.late && later > 0) {
    const before = await prisma.appointment.findMany({ where: { patient_id: id, ...HAPPENING, scheduled_date: extras.late === 'cancel' ? { gte: stay.start_date, lt: dates.start_date } : { gte: stay.start_date, lte: stay.end_date } }, include: { Therapy: { select: { name: true } } } });
    // Arriving later and leaving sooner in one save is one batch, so one Undo puts both back.
    const missed = extras.late === 'cancel' && extras.cancel_after ? [...before, ...left] : before;
    const day = (d: Date, n = 0) => new Date(d.getTime() + n * 86400000).toISOString().slice(0, 10);
    if (missed.length) {
      const out = await applyPlan(missed.map((a) => ({ appointment_id: a.id, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, start_time: a.start_time, date: day(a.scheduled_date, extras.late === 'shift' ? later : 0), ...(extras.late === 'cancel' ? { cancel: true, reason: 'arrived late' } : {}) })), prisma, stayChange(id, stay, dates, extras.late === 'shift'));
      batch_id = out.batch_id;
      if (extras.late === 'cancel') cancelled = out.applied; else shifted = out.applied;
    }
    // A pushed treatment keeps its therapist, room and time; where that now clashes, the day's check offers the fix in one pass.
    if (extras.late === 'shift') for (const a of missed) {
      const to = new Date(`${day(a.scheduled_date, later)}T00:00:00.000Z`);
      const hit = findConflict({ id: a.id, scheduled_date: to, start_time: a.start_time, duration_minutes: a.duration_minutes, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, patient_id: a.patient_id, therapy_id: a.therapy_id }, await loadDay(to, prisma));
      if (hit) clashes.push(`${a.Therapy.name} on ${day(to)}: ${hit.message}`);
    }
  }
  if (extras.cancel_after && left.length && !batch_id) {
    const out = await applyPlan(left.map((a) => ({ appointment_id: a.id, staff_id: a.staff_id, co_staff_ids: [], room_id: a.room_id, start_time: a.start_time, date: a.scheduled_date.toISOString().slice(0, 10), cancel: true, reason: 'stay shortened' })), prisma, stayChange(id, stay, dates));
    batch_id = out.batch_id; cancelled = out.applied;
  }
  const warning = extras.guest_room_id ? await strangerRoommates(prisma, stay.id) : null;
  res.json({ stay: updated, warning, rooms_before: { guest_room_id: stay.guest_room_id, earlier: earlier.map((e) => ({ guest_room_id: e.guest_room_id, until: e.until.toISOString().slice(0, 10) })) }, left_over: extras.cancel_after ? [] : left.map(({ Therapy, ...a }) => a), cancelled, shifted, clashes, batch_id, moved_with });
});

/** Kept with the treatments a change of stay cancelled or moved: whose, and the dates before and after, for the Log's line. */
const stayChange = (patient_id: string, was: { start_date: Date; end_date: Date }, now: { start_date: Date; end_date: Date }, moved = false) => ({
  about: { stay: { patient_id, moved, was: [was.start_date, was.end_date].map((d) => d.toISOString().slice(0, 10)), now: [now.start_date, now.end_date].map((d) => d.toISOString().slice(0, 10)) } },
});

/** Groups with a stay not yet over (#1196): each name, how many, and the dates they span. */
app.get('/groups', async (_req: Request, res: Response) => {
  const tz = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  const today = new Date(`${centreClock(tz).date}T00:00:00.000Z`);
  const stays = await prisma.patientStay.findMany({ where: { group_name: { not: null }, end_date: { gte: today } }, include: { Patient: { select: { id: true, name: true } }, GuestRoom: { select: { name: true } } }, orderBy: { start_date: 'asc' } });
  const [holds, programme, staff, rooms] = await Promise.all([
    prisma.groupHold.findMany({ where: { end_date: { gte: today } }, include: { Accommodation: { select: { name: true } } }, orderBy: { start_date: 'asc' } }),
    prisma.programEvent.findMany({ where: { patients_scope: 'group', OR: [{ end_date: { gte: today } }, { from_day: { not: null } }] }, orderBy: { start_time: 'asc' } }),
    prisma.staff.findMany({ select: { id: true, name: true } }), prisma.therapyRoom.findMany({ select: { id: true, name: true } }),
  ]);
  const by = new Map<string, typeof stays>();
  for (const h of holds) by.set(h.group_name, by.get(h.group_name) ?? []);
  for (const s of stays) by.set(s.group_name!, [...(by.get(s.group_name!) ?? []), s]);
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  res.json([...by].map(([name, ss]) => {
    const hs = holds.filter((h) => h.group_name === name);
    const dates = [...ss, ...hs];
    return {
      name, count: ss.length, start_date: ymd(dates.reduce((m, s) => (s.start_date < m ? s.start_date : m), dates[0].start_date)), end_date: ymd(dates.reduce((m, s) => (s.end_date > m ? s.end_date : m), dates[0].end_date)),
      guests: ss.map((s) => ({ stay_id: s.id, patient_id: s.Patient.id, name: s.Patient.name, start_date: ymd(s.start_date), end_date: ymd(s.end_date), room: s.GuestRoom?.name ?? null, started: s.start_date <= today })),
      /** Rooms held before the names arrive; `filled` counts the group's guests already given a room of the type. */
      /** The shared programme (#1196): what the whole group does each day; each guest's own treatments go on top. */
      programme: programme.filter((e) => e.group_name === name).map((e) => ({ id: e.id, activity_name: e.activity_name, start_time: e.start_time, end_time: e.end_time, is_optional: e.is_optional, from_day: e.from_day, to_day: e.to_day, staff_ids: e.staff_ids, room_id: e.room_id, leader: staff.filter((x) => e.staff_ids.includes(x.id)).map((x) => x.name).join(', ') || null, room: rooms.find((x) => x.id === e.room_id)?.name ?? null })),
      holds: hs.map((h) => ({ accommodation_id: h.accommodation_id, type: h.Accommodation.name, rooms: h.rooms, start_date: ymd(h.start_date), end_date: ymd(h.end_date), keep_until: h.keep_until ? ymd(h.keep_until) : null, lapsed: !!h.keep_until && h.keep_until < today, filled: new Set(ss.filter((s) => s.accommodation_id === h.accommodation_id && s.guest_room_id).map((s) => s.guest_room_id)).size })),
    };
  }));
});

/**
 * The days a group needs more therapist time than is free (#1242): each guest's day is counted at two hours of
 * treatment, less what is booked already, against the minutes the therapists in that day have left. A warning, never a refusal.
 */
// ponytail: two hours a guest is the seed's usual day; read it from the guests' packages if centres differ.
const GUEST_MINUTES = 120;
app.get('/groups/capacity', async (req: Request, res: Response) => {
  const name = z.string().trim().min(1).max(60).parse(req.query.name);
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  // Guests without treatments of their own need no therapist's hours.
  if (settings?.own_treatments === false) { res.json([]); return; }
  const tz = settings?.timezone || 'Asia/Kolkata';
  const today = centreClock(tz).date;
  const stays = await prisma.patientStay.findMany({ where: { group_name: name, companion: false } });
  const holds = await prisma.groupHold.findMany({ where: { group_name: name } });
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const spanOf = [...stays, ...holds];
  if (!spanOf.length) { res.json([]); return; }
  const first = [today, ymd(spanOf.reduce((m, s) => (s.start_date < m ? s.start_date : m), spanOf[0].start_date))].sort()[1];
  const last = ymd(spanOf.reduce((m, s) => (s.end_date > m ? s.end_date : m), spanOf[0].end_date));
  const booked = await prisma.appointment.findMany({ where: { patient_id: { in: stays.map((s) => s.patient_id) }, ...HAPPENING, scheduled_date: { gte: new Date(`${first}T00:00:00.000Z`), lte: new Date(`${last}T00:00:00.000Z`) } }, select: { patient_id: true, scheduled_date: true, duration_minutes: true } });
  const out: { date: string; guests: number; needed: number; free: number }[] = [];
  for (let week = first; week <= last; week = new Date(Date.parse(`${week}T00:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10)) {
    const w = await staffWeek(week, prisma);
    w.days.forEach((date, i) => {
      if (date > last) return;
      const day = new Date(`${date}T00:00:00.000Z`);
      const here = stays.filter((s) => s.start_date <= day && s.end_date >= day);
      // Held rooms not yet named are guests too.
      const unnamed = holds.filter((h) => h.start_date <= day && h.end_date >= day).reduce((n, h) => n + Math.max(0, h.rooms - new Set(stays.filter((s) => s.accommodation_id === h.accommodation_id && s.guest_room_id).map((s) => s.guest_room_id)).size), 0);
      const free = w.rows.filter((r) => r.role !== 'doctor').reduce((n, r) => n + Math.max(0, r.days[i].capacity - r.days[i].booked), 0);
      // What is booked already is out of the free minutes, so only the rest of each guest's day is still needed.
      const mine = (id: string) => booked.filter((a) => a.patient_id === id && ymd(a.scheduled_date) === date).reduce((n, a) => n + a.duration_minutes, 0);
      const needed = here.reduce((n, s) => n + Math.max(0, GUEST_MINUTES - mine(s.patient_id)), 0) + unnamed * GUEST_MINUTES;
      if (needed > free) out.push({ date, guests: here.length + unnamed, needed, free });
    });
  }
  res.json(out);
});

/** 1 is arrival, -1 the last day. Two days counted from the same end must be in order. */
const stayDay = z.number().int().min(-60).max(60).refine((n) => n !== 0).nullable().optional();
const daysInOrder = (b: { from_day?: number | null; to_day?: number | null }) =>
  (b.from_day == null) === (b.to_day == null) && (!b.from_day || !b.to_day || Math.sign(b.from_day) !== Math.sign(b.to_day) || b.from_day <= b.to_day);

/**
 * The group's own timetable (#1196): a class every day or on some days of its stay, with who leads it and where. It
 * prints in each guest's row of the day sheet, and the day check names a treatment that covers a required part of it.
 * A leader or room that is not free is refused with the reason.
 */
const hhmm = z.string().regex(/^\d\d:\d\d$/);
const groupName = z.string().trim().min(1).max(60);
const groupClass = z.object({
  name: groupName, activity_name: z.string().trim().min(1).max(80), start_time: hhmm, end_time: hhmm, is_optional: z.boolean().default(false),
  from_day: stayDay, to_day: stayDay, staff_ids: z.array(z.string().uuid()).max(10).default([]), room_id: z.string().uuid().nullable().default(null),
}).refine((b) => b.end_time > b.start_time, 'It must end after it starts').refine(daysInOrder, 'The first day must come before the last');
async function saveGroupClass(req: Request, res: Response, before?: ProgramEvent) {
  const { name, from_day, to_day, ...body } = groupClass.parse(req.body);
  const c = { ...body, from_day: from_day ?? 1, to_day: to_day ?? -1, notes: before?.notes ?? null, required_amenities: before?.required_amenities ?? [] };
  const today = (await fromToday()).gte;
  const fitted = await fit(prisma, name, [c], today, before ? [before.id] : []);
  if (!fitted) { res.status(404).json({ error: 'Group not found' }); return; }
  // A new name for a class whose leader has since gone on leave is saved: only what is being chosen now is refused.
  const asBefore = !!before && (['start_time', 'end_time', 'room_id', 'from_day', 'to_day'] as const).every((k) => before[k] === c[k]) && before.staff_ids.join() === c.staff_ids.join();
  const no = asBefore ? [] : fitted[0].skip ? [`It would never run: ${fitted[0].skip}`] : fitted[0].without;
  if (no.length) { res.status(409).json({ error: `${no.join('. ')}. Choose another, or leave it empty.` }); return; }
  const saved = before ? await prisma.programEvent.update({ where: { id: before.id }, data: row(name, c) }) : await prisma.programEvent.create({ data: row(name, c) });
  res.status(before ? 200 : 201).json({ ...saved, off: fitted[0].off });
}
app.post('/groups/programme', (req: Request, res: Response) => saveGroupClass(req, res));
app.put('/groups/programme/:id', async (req: Request, res: Response) => {
  const before = await prisma.programEvent.findFirst({ where: { id: String(req.params.id), patients_scope: 'group' } });
  if (!before) { res.status(404).json({ error: 'Class not found' }); return; }
  await saveGroupClass(req, res, before);
});
/** One, or several with commas between: the Undo of a copy takes back exactly what it added. `keep` answers with what was removed, for its Undo. */
app.delete('/groups/programme/:id', async (req: Request, res: Response) => {
  const where = { id: { in: String(req.params.id).split(',') }, patients_scope: 'group' };
  const removed = req.query.keep ? await prisma.programEvent.findMany({ where }) : null;
  await prisma.programEvent.deleteMany({ where });
  if (removed) res.json(removed);
  else res.status(204).end();
});
const text = z.string().max(2000).nullable();
const when = z.coerce.date().nullable();
const removedClass = z.object({
  id: z.string().uuid(), activity_name: z.string(), start_time: hhmm, end_time: hhmm, is_optional: z.boolean(), from_day: stayDay, to_day: stayDay,
  date: when, start_date: when, end_date: when, recurrence: text, weekdays: z.array(z.string()), notes: text, audience: text, required_amenities: z.array(z.string()),
  room_id: text, staff_id: text, staff_ids: z.array(z.string()), staff_scope: text, group_name: groupName, patient_ids: z.array(z.string()),
});
/** Undo of a removal: the rows as they were. Not checked again, or a leader since gone would lose the class for good. */
app.post('/groups/programme/restore', async (req: Request, res: Response) => {
  const rows = z.array(removedClass).min(1).max(20).parse(req.body);
  await prisma.programEvent.createMany({ data: rows.map((r) => ({ ...r, patients_scope: 'group' })), skipDuplicates: true });
  res.status(201).json({ ids: rows.map((r) => r.id) });
});

/** An earlier group's timetable for this one: which groups have one, what copying gives, and the copy itself. */
app.get('/groups/programme/earlier', async (req: Request, res: Response) => {
  res.json(await earlier(prisma, groupName.parse(req.query.name), (await fromToday()).gte));
});
app.get('/groups/programme/copy', async (req: Request, res: Response) => {
  const q = z.object({ name: groupName, from: groupName }).parse(req.query);
  const classes = await copied(prisma, q.from, q.name, (await fromToday()).gte);
  if (!classes) { res.status(404).json({ error: 'Group not found' }); return; }
  res.json(classes);
});
app.post('/groups/programme/copy', async (req: Request, res: Response) => {
  const body = z.object({ name: groupName, from: groupName }).parse(req.body);
  const today = (await fromToday()).gte;
  // Read and written together: two taps on a slow line copy it once, and what was free a minute ago is asked again.
  const out = await prisma.$transaction(async (tx) => {
    await lockStays(tx);
    const classes = await copied(tx, body.from, body.name, today);
    const news = classes?.filter((c) => !c.skip);
    return news && { ids: (await tx.programEvent.createManyAndReturn({ data: news.map((c) => row(body.name, c)), select: { id: true } })).map((e) => e.id), without: news.filter((c) => c.without.length).length };
  });
  if (!out) { res.status(404).json({ error: 'Group not found' }); return; }
  res.status(201).json(out);
});

/**
 * Hold rooms for a group (#1196): the dates and how many rooms of each type, before the names arrive. Replaces the
 * group's holds; 0 rooms of a type lets them go. A type without that many rooms free on every night is refused, named.
 */
app.put('/groups/hold', async (req: Request, res: Response) => {
  const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const body = z.object({ name: z.string().trim().min(1).max(60), start_date: ymd, end_date: ymd, rooms: z.array(z.object({ accommodation_id: z.string().uuid(), rooms: z.number().int().min(0).max(100) })).max(20), keep_until: ymd.nullable().optional() }).refine((b) => b.end_date > b.start_date, 'Leaving must be after arriving').parse(req.body);
  const [start, end] = [new Date(`${body.start_date}T00:00:00.000Z`), new Date(`${body.end_date}T00:00:00.000Z`)];
  const out = await prisma.$transaction(async (tx) => {
    await lockStays(tx);
    const rooms = await guestRoomsFor(tx, start, end, undefined, body.name);
    const guests = await tx.patientStay.findMany({ where: { group_name: body.name, guest_room_id: { not: null } }, select: { guest_room_id: true, accommodation_id: true } });
    for (const want of body.rooms.filter((r) => r.rooms > 0)) {
      const ofType = rooms.filter((r) => r.accommodation_id === want.accommodation_id);
      const mine = new Set(guests.filter((g) => g.accommodation_id === want.accommodation_id).map((g) => g.guest_room_id)).size;
      const free = ofType.filter((r) => r.free).length;
      if (free + mine < want.rooms) return { refused: { reason: 'NOT_ENOUGH_ROOMS', message: `Only ${free + mine} ${ofType[0]?.type ?? 'rooms'} ${free + mine === 1 ? 'is' : 'are'} free for all those nights, not ${want.rooms}.` } };
    }
    await tx.groupHold.deleteMany({ where: { group_name: body.name } });
    await tx.groupHold.createMany({ data: body.rooms.filter((r) => r.rooms > 0).map((r) => ({ group_name: body.name, start_date: start, end_date: end, accommodation_id: r.accommodation_id, rooms: r.rooms, keep_until: body.keep_until ? new Date(`${body.keep_until}T00:00:00.000Z`) : null })) });
    return { ok: true };
  });
  if ('refused' in out) { res.status(409).json(out.refused); return; }
  res.json(out);
});

/**
 * The organiser moves the dates (#1196): every stay of the group not yet begun moves by the same days, with its
 * treatments and any planned room move, its room re-checked. One that cannot move (already here, or its room
 * taken) is listed, never left silently. Moving back by the same days is the Undo.
 */
app.post('/groups/move', async (req: Request, res: Response) => {
  const body = z.object({ name: z.string().trim().min(1).max(60), days: z.number().int().min(-60).max(60).refine((n) => n !== 0) }).parse(req.body);
  const tz = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  const today = new Date(`${centreClock(tz).date}T00:00:00.000Z`);
  const stays = await prisma.patientStay.findMany({ where: { group_name: body.name, end_date: { gte: today } }, include: { Patient: { select: { name: true } }, EarlierRooms: true } });
  const shift = (d: Date) => new Date(d.getTime() + body.days * 86400000);
  const moved: string[] = [];
  const not_moved: { name: string; why: string }[] = [];
  const appts: { appointment_id: string; staff_id: string | null; co_staff_ids: string[]; room_id: string | null; start_time: string; date: string }[] = [];
  for (const s of stays) {
    if (s.start_date <= today || shift(s.start_date) <= today) { not_moved.push({ name: s.Patient.name, why: s.start_date <= today ? 'already here' : 'would arrive today or before' }); continue; }
    const [start, end] = [shift(s.start_date), shift(s.end_date)];
    // ponytail: a stay with a planned room move is moved unchecked; check each span if groups with moves appear.
    const refused = s.guest_room_id && s.on_site && !s.EarlierRooms.length ? await guestRoomRefusal(prisma, s.guest_room_id, start, end, s.id, body.name) : null;
    if (refused) { not_moved.push({ name: s.Patient.name, why: refused.message.slice(0, refused.message.indexOf('.') + 1) }); continue; }
    await prisma.$transaction(async (tx) => {
      await lockStays(tx);
      await tx.patientStay.update({ where: { id: s.id }, data: { start_date: start, end_date: end } });
      for (const e of s.EarlierRooms) await tx.earlierGuestRoom.update({ where: { id: e.id }, data: { until: shift(e.until) } });
    });
    await shiftDiet(s.patient_id, s.start_date, s.end_date, body.days, prisma);
    for (const a of await prisma.appointment.findMany({ where: { patient_id: s.patient_id, ...HAPPENING, scheduled_date: { gte: s.start_date, lte: s.end_date } } }))
      appts.push({ appointment_id: a.id, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, start_time: a.start_time, date: shift(a.scheduled_date).toISOString().slice(0, 10) });
    moved.push(s.Patient.name);
  }
  // The held rooms move with the group, unless the group is already here.
  // ponytail: moved unchecked; the hold then shows taken only where rooms are empty. Check it if a moved hold ever overbooks.
  const holds = await prisma.groupHold.findMany({ where: { group_name: body.name, start_date: { gt: today } } });
  for (const h of holds) if (shift(h.start_date) > today) await prisma.groupHold.update({ where: { id: h.id }, data: { start_date: shift(h.start_date), end_date: shift(h.end_date) } });
  // So does its programme, unless it has begun.
  for (const e of await prisma.programEvent.findMany({ where: { patients_scope: 'group', group_name: body.name, start_date: { gt: today } } })) if (shift(e.start_date!) > today) await prisma.programEvent.update({ where: { id: e.id }, data: { start_date: shift(e.start_date!), end_date: shift(e.end_date!) } });
  const batch = appts.length ? await applyPlan(appts, prisma) : null;
  res.json({ moved, not_moved, batch_id: batch?.batch_id ?? null, taken: moved.length || holds.length ? (await taken(prisma, body.name, today)).map(({ without: _without, ...t }) => t) : [] });
});

/**
 * A pause in treatments (#1194): ill for a few days, or menstruating in Panchakarma. The room and meals stay.
 * 'drop' cancels the treatments on those days ("paused"); 'push' moves every treatment from the first paused
 * day later by the length of the pause, and the stay with them, the room re-checked first. One batch, one Undo.
 */
app.post('/patients/:id/stays/:stayId/pause', async (req: Request, res: Response) => {
  const stay = await stayOf(req);
  if (!stay) { res.status(404).json({ error: 'Stay not found' }); return; }
  const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const body = z.object({ from: ymd, to: ymd, mode: z.enum(['drop', 'push']), reason: z.string().trim().max(80).optional() }).refine((b) => b.to >= b.from).parse(req.body);
  const [from, to] = [new Date(`${body.from}T00:00:00.000Z`), new Date(`${body.to}T00:00:00.000Z`)];
  if (from < stay.start_date || to > stay.end_date) { res.status(409).json({ reason: 'NOT_STAYING', message: 'The pause is outside the stay.' }); return; }
  const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  const end = new Date(stay.end_date.getTime() + days * 86400000);
  if (body.mode === 'push' && stay.guest_room_id && stay.on_site) {
    const refused = await guestRoomRefusal(prisma, stay.guest_room_id, stay.end_date, end, stay.id);
    if (refused) { res.status(409).json(refused); return; }
  }
  const booked = await prisma.appointment.findMany({ where: { patient_id: stay.patient_id, ...HAPPENING, scheduled_date: body.mode === 'drop' ? { gte: from, lte: to } : { gte: from, lte: stay.end_date } }, include: { Therapy: { select: { name: true } } } });
  const day = (d: Date, n = 0) => new Date(d.getTime() + n * 86400000).toISOString().slice(0, 10);
  const reason = `paused${body.reason ? `: ${body.reason}` : ''}`;
  const out = booked.length ? await applyPlan(booked.map((a) => ({ appointment_id: a.id, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, start_time: a.start_time, date: day(a.scheduled_date, body.mode === 'push' ? days : 0), ...(body.mode === 'drop' ? { cancel: true, reason } : {}) })), prisma, body.mode === 'push' ? stayChange(stay.patient_id, stay, { start_date: stay.start_date, end_date: end }, true) : {}) : null;
  if (body.mode === 'push') {
    await prisma.patientStay.update({ where: { id: stay.id }, data: { end_date: end, duration_days: stay.duration_days + days } });
    await extendDiet(stay.patient_id, stay.end_date, end, prisma);
  }
  const clashes: string[] = [];
  if (body.mode === 'push') for (const a of booked) {
    const at = new Date(`${day(a.scheduled_date, days)}T00:00:00.000Z`);
    const hit = findConflict({ id: a.id, scheduled_date: at, start_time: a.start_time, duration_minutes: a.duration_minutes, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, patient_id: a.patient_id, therapy_id: a.therapy_id }, await loadDay(at, prisma));
    if (hit) clashes.push(`${a.Therapy.name} on ${day(at)}: ${hit.message}`);
  }
  res.json({ batch_id: out?.batch_id ?? null, changed: out?.applied ?? 0, end_before: day(stay.end_date), end_date: day(body.mode === 'push' ? end : stay.end_date), clashes, days });
});

/**
 * A guest who never came (#980). The stay goes, so the room, the meals, Form C and the
 * records no longer count it; its treatments are cancelled "did not arrive" in one
 * batch. What was removed is kept in the audit row, so Undo puts all of it back.
 * Refused once a treatment in the stay was given: then they did arrive.
 */
app.post('/patients/:id/stays/:stayId/did-not-arrive', async (req: Request, res: Response) => {
  const stay = await stayOf(req);
  if (!stay) { res.status(404).json({ error: 'Stay not found' }); return; }
  // A stay already over is a record, not a booking (#1215): only the centre's today decides, never the phone that asked.
  const tz = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  if (stay.end_date.toISOString().slice(0, 10) < centreClock(tz).date) { res.status(409).json({ reason: 'STAY_OVER', message: 'This stay is already over, so it stays on the record.' }); return; }
  const inStay = { patient_id: stay.patient_id, scheduled_date: { gte: stay.start_date, lte: stay.end_date } };
  if (await prisma.appointment.count({ where: { ...inStay, status: 'completed' } })) { res.status(409).json({ reason: 'ARRIVED', message: 'A treatment in this stay was given, so they did arrive.' }); return; }
  const [booked, segments, meals] = await Promise.all([
    prisma.appointment.findMany({ where: { ...inStay, ...HAPPENING } }),
    prisma.dietPlanSegment.findMany({ where: { patient_id: stay.patient_id, start_date: { lte: stay.end_date }, end_date: { gte: stay.start_date } } }),
    prisma.dietPlan.findMany({ where: { patient_id: stay.patient_id, date: { gte: stay.start_date, lte: stay.end_date } } }),
  ]);
  const batch = booked.length ? await applyPlan(booked.map((a) => ({ appointment_id: a.id, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, start_time: a.start_time, date: a.scheduled_date.toISOString().slice(0, 10), cancel: true, reason: 'did not arrive' })), prisma) : null;
  // A diet segment past the stay belongs to the next one; only what lies inside this stay goes.
  const ours = segments.filter((g) => g.start_date >= stay.start_date && g.end_date <= stay.end_date);
  const log = await prisma.$transaction(async (tx) => {
    await tx.dietPlan.deleteMany({ where: { id: { in: meals.map((m) => m.id) } } });
    await tx.dietPlanSegment.deleteMany({ where: { id: { in: ours.map((g) => g.id) } } });
    await tx.patientStay.delete({ where: { id: stay.id } });
    return tx.auditLog.create({ data: { admin_id: req.user?.email || 'admin', action: 'did_not_arrive', entity_type: 'stay', entity_id: stay.id, old_value: { stay, segments: ours, meals, batch_id: batch?.batch_id ?? null } as any } });
  });
  res.json({ undo_id: log.id, cancelled: batch?.applied ?? 0 });
});
app.post('/stays/did-not-arrive/undo', async (req: Request, res: Response) => {
  const { undo_id } = z.object({ undo_id: z.string().uuid() }).parse(req.body);
  const row = await prisma.auditLog.findUnique({ where: { id: undo_id } });
  if (!row || row.action !== 'did_not_arrive') { res.status(404).json({ error: 'Nothing to undo' }); return; }
  const was = row.old_value as any;
  // Nulls are left out: they are the default, and Prisma refuses a bare null for a Json field.
  const set = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)) as any;
  const stay = set(was.stay);
  // The room may have been given to someone else meanwhile: the stay comes back without it rather than not at all.
  const refused = stay.guest_room_id && stay.on_site ? await guestRoomRefusal(prisma, stay.guest_room_id, new Date(stay.start_date), new Date(stay.end_date)) : null;
  await prisma.$transaction(async (tx) => {
    await tx.patientStay.create({ data: { ...stay, ...(refused ? { guest_room_id: null } : {}) } });
    if (was.segments.length) await tx.dietPlanSegment.createMany({ data: was.segments.map(set) });
    if (was.meals.length) await tx.dietPlan.createMany({ data: was.meals.map(set) });
    await tx.auditLog.update({ where: { id: row.id }, data: { action: 'did_not_arrive_undone' } });
  });
  if (was.batch_id) await undoReplan(was.batch_id, prisma, { anyway: true });
  res.json({ ok: true, room_lost: !!refused });
});

// Meals by date (#285 story 7).
app.get('/patients/:id/diet', async (req: Request, res: Response) => {
  const { date } = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.query);
  const out = await dietTimeline(String(req.params.id), date, prisma);
  if (!out) { res.status(404).json({ error: 'No stay to plan meals for' }); return; }
  // The patient's own lines beside the plan (#355), edited in the same sheet.
  const own = await prisma.patient.findUnique({ where: { id: String(req.params.id) }, select: { food_limits: true, medication: true, before_treatment: true, after_treatment: true } });
  res.json({ ...out, own, course: await courseDiet(String(req.params.id), date, prisma) });
});
/** The purification course's three diets in one tap (#986), and its Undo. */
app.post('/patients/:id/diet/course', async (req: Request, res: Response) => {
  const { date } = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.body);
  const out = await applyCourseDiet(String(req.params.id), date, prisma);
  if (!out) { res.status(409).json({ error: 'No purification course to follow, or it is already followed.' }); return; }
  res.json(out);
});
app.post('/patients/:id/diet/course/undo', async (req: Request, res: Response) => {
  const body = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), previous: z.array(z.object({ id: z.string().uuid(), start_date: z.string(), end_date: z.string(), template_id: z.string().uuid().nullable(), overrides: z.unknown().optional(), template_label: z.string().nullable().optional(), therapy_ids: z.array(z.string()).optional(), description: z.string().nullable().optional() })).max(50) }).parse(req.body);
  await restoreDiet(String(req.params.id), body.date, body.previous, prisma);
  res.json({ ok: true });
});
app.post('/patients/:id/diet', async (req: Request, res: Response) => {
  const body = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), template_id: z.string().uuid() }).parse(req.body);
  const out = await startDietFrom(String(req.params.id), body.from, body.template_id, prisma);
  if ('error' in out) { res.status(400).json({ error: out.error }); return; }
  res.json(await dietTimeline(String(req.params.id), body.from, prisma));
});

// TimeOff (with Holidays alias)
const timeoffSchema = z.object({
  entity_type: z.enum(['center','staff','room','guest_room','therapy','patient']),
  entity_id: z.string().uuid().nullable().optional(),
  date: z.string().optional().nullable(),
  start_date: z.string().optional().nullable(),
  end_date: z.string().optional().nullable(),
  start_time: z.string().optional().nullable(),
  end_time: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  /** False records the leave and leaves the day for the admin to plan (#285 story 9); absent plans it, as the assistant expects. */
  plan: z.boolean().optional(),
  /** A centre closure only: move that day's treatments to the next open day (#933). */
  move: z.boolean().optional(),
  /** A guest resting a day (#1328): `move` or `cancel` that day's treatments. */
  cancel: z.boolean().optional(),
});

const getTimeOffHandler = async (req: Request, res: Response) => {
  const from = req.query.from as string | undefined;
  const to = req.query.to as string | undefined;
  if (from && to) {
    const fromD = new Date(from);
    const toD = new Date(to);
    const baseWhere: Prisma.TimeOffWhereInput = {
      OR: [
        { date: { gte: fromD, lte: toD } },
        { AND: [{ start_date: { lte: toD } }, { end_date: { gte: fromD } }] },
      ],
    };
    res.json(await prisma.timeOff.findMany({ where: baseWhere, orderBy: [{ start_date: 'desc' }, { date: 'desc' }] }));
    return;
  }
  const data = await prisma.timeOff.findMany({ orderBy: [{ start_date: 'desc' }, { date: 'desc' }] });
  res.json(data);
};

const createTimeOffHandler = async (req: Request, res: Response) => {
  try {
    // A part-day leave that ends where it starts covers nothing yet looks saved (#571).
    const { plan, move, cancel, ...body } = timeoffSchema.refine((b) => !b.start_time || !b.end_time || b.start_time < b.end_time, 'The leave must end after it starts.').parse(req.body);
    const data: any = { ...body };
    if (body.date) data.date = new Date(body.date);
    if (body.start_date) data.start_date = new Date(body.start_date);
    if (body.end_date) data.end_date = new Date(body.end_date);
    if (!data.date) {
      if (data.start_date) data.date = new Date(data.start_date);
      else if (data.end_date) data.date = new Date(data.end_date);
    }
    // The same absence for the same person and days is one row: a double tap or a retry after an interrupted plan finds the first (#936).
    const same = { entity_type: data.entity_type, entity_id: data.entity_id ?? null, date: data.date ?? null, start_date: data.start_date ?? null, end_date: data.end_date ?? null, start_time: data.start_time ?? null, end_time: data.end_time ?? null };
    const h = (await prisma.timeOff.findFirst({ where: same })) ?? (await prisma.timeOff.create({ data }));

    // Recording an absence is the moment the day has to be rebuilt: the admin
    // is the only person here, and a treatment left on the name of someone who
    // is not coming in prints on the day sheet as though it will happen.
    let replan = null;
    if (h.entity_type === 'staff' && h.entity_id && plan !== false) {
      const days = datesCovered(h);
      const results = [];
      for (const d of days) results.push(await replanStaffDay(h.entity_id, d, prisma, { apply: true, timeOffId: h.id }));
      replan = results.filter((r) => r.moved.length || r.proposed.length || r.unplaced.length);
    }
    // A room out of use is the same moment (#659): each day it covers is planned
    // once, so its treatments cannot be sent to the same other room at the same minute.
    // The centre shut for some hours (#985) moves what falls in them the same way, all rooms at once.
    // A guest who arrived hours late, or is out for some hours (#1240): their treatments then move later that day the same way.
    if (((h.entity_type === 'room' && h.entity_id) || (h.entity_type === 'patient' && h.entity_id && h.start_time) || (h.entity_type === 'center' && h.start_time && move)) && plan !== false) {
      const results = [];
      for (const d of datesCovered(h)) results.push(await replanRoomDay(h, d, prisma));
      replan = results.filter((r) => r.moved.length || r.proposed.length || r.unplaced.length);
    }
    // A closed day with treatments booked (#933): they move to the next open day, once.
    let moved = null;
    if (h.entity_type === 'center' && !h.start_time && move) {
      const first = (h.start_date ?? h.date)!.toISOString().slice(0, 10);
      moved = await moveOffClosedDays(first, (h.end_date ?? h.date)!.toISOString().slice(0, 10), prisma, { timeOffId: h.id });
    }
    let rested = null;
    if (h.entity_type === 'patient' && h.entity_id && !h.start_time && h.description === NO_TREATMENTS && h.date) {
      const clock = centreClock((await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata');
      const today = h.date.toISOString().slice(0, 10) === clock.date;
      rested = await restPatientDay(h.entity_id, h.date, prisma, { timeOffId: h.id, cancel: cancel === true, from: today ? clock.time : undefined });
    }
    res.status(201).json({ ...h, replan, moved, rested });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'TimeOff creation failed' });
  }
};

const deleteTimeOffHandler = async (req: Request, res: Response) => {
  const id = String(req.params.id);
  try {
    // Deleting the absence undoes what recording it did: the therapist is
    // coming in after all, so their day goes back as it was.
    const batches = await prisma.auditLog.findMany({ where: { action: { in: ['replan', 'dayfix'] } }, orderBy: { timestamp: 'desc' }, take: 50 });
    for (const b of batches) {
      if ((b.old_value as { time_off_id?: string } | null)?.time_off_id === id) await undoReplan(b.id, prisma);
    }
    // Already gone (undoing its fix can remove it first): the caller's wish is met.
    await prisma.timeOff.deleteMany({ where: { id } });
    res.status(204).end();
  } catch (e) {
    console.error('timeoff delete failed', id, e);
    res.status(500).json({ error: 'Delete failed' });
  }
};

const updateTimeOffHandler = async (req: Request, res: Response) => {
  const id = req.params.id;
  try {
    const { plan: _plan, move: _move, cancel: _cancel, ...body } = timeoffSchema.partial().parse(req.body);
    const data: any = { ...body };
    if (body.date) data.date = new Date(body.date);
    if (body.start_date) data.start_date = new Date(body.start_date);
    if (body.end_date) data.end_date = new Date(body.end_date);
    const h = await prisma.timeOff.update({ where: { id }, data });
    res.json(h);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'TimeOff update failed' });
  }
};

/** Every date an absence covers, capped at a fortnight: a replan is a day's work. */
const datesCovered = (h: { date: Date | null; start_date: Date | null; end_date: Date | null }) => {
  if (h.start_date && h.end_date) {
    const out: Date[] = [];
    for (const d = new Date(h.start_date); d <= h.end_date && out.length < 14; d.setDate(d.getDate() + 1)) out.push(new Date(d));
    return out;
  }
  return h.date ? [h.date] : [];
};

/** The plan for one therapist's day: what it would do, or what it did. */

/** A row the admin has decided themselves, which the plan must keep. */
const pinSchema = z.object({
  appointment_id: z.string().uuid(),
  staff_id: z.string().uuid().nullable(),
  co_staff_ids: z.array(z.string().uuid()).default([]),
  room_id: z.string().uuid().nullable(),
  start_time: z.string(),
  date: z.string(),
  cancel: z.boolean().optional(),
});

/**
 * What is wrong with one day and the one plan that fixes it — the rulebook the
 * header and Verify both read. The rules are `appointmentGuard` and `planDay`,
 * never a copy of them.
 *
 * `pins` are the rows the admin has changed by hand; the plan is worked out
 * again around them, so what is on the screen is always something that can be
 * accepted whole.
 */
app.post('/day-check', async (req: Request, res: Response) => {
  const body = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    pins: z.array(pinSchema).optional(),
  }).parse(req.body);
  res.json(await checkDay(new Date(body.date), prisma, {
    pins: body.pins as Pin[] | undefined,
  }));
});

/** Who is on leave, and when each therapist is tied up, for the schedule's "who is free". */
// Private links (#219): the person's link, made on first ask. ?renew=1 makes a
// new one, which stops the old.
/** An SOS or a guest unwell, on the admin's screen until someone marks it seen (#1474). Any staff report can be marked. */
app.get('/link-alerts', async (_req: Request, res: Response) => { res.json(await openAlerts(prisma)); });
app.post('/link-issues/:id/seen', async (req: Request, res: Response) => {
  const { count } = await prisma.linkIssue.updateMany({ where: { id: String(req.params.id) }, data: { seen: true } });
  if (!count) { res.status(404).json({ error: 'Not found' }); return; }
  res.json({ ok: true });
});

app.post('/staff/:id/link', requireAdmin, async (req: Request, res: Response) => {
  const s = await prisma.staff.findUniqueOrThrow({ where: { id: String(req.params.id) } });
  const token = s.link_token && req.query.renew !== '1' ? s.link_token : (await prisma.staff.update({ where: { id: s.id }, data: { link_token: newLinkToken() } })).link_token;
  // The phone lets the screen offer Send on WhatsApp to this person (#413).
  res.json({ token, phone: s.phone });
});
// A photo of the passport or ID, read from while copying Form C (#510), and the patient's own face (#1429): one of each
// per patient, a JPEG shrunk on the phone. The face is for whoever may open the patient; the passport for the admin.
type PhotoTable = Pick<typeof prisma.patientPhoto, 'findUnique' | 'upsert' | 'deleteMany'>;
for (const [path, photos, guard] of [
  ['/patients/:id/passport-photo', prisma.patientPhoto, [requireAdmin]], ['/patients/:id/face-photo', prisma.patientFace as unknown as PhotoTable, []],
] as [string, PhotoTable, (typeof requireAdmin)[]][]) {
  app.get(path, ...guard, async (req: Request, res: Response) => {
    const photo = await photos.findUnique({ where: { patient_id: String(req.params.id) } });
    if (!photo) { res.status(404).json({ error: 'No photo kept.' }); return; }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(Buffer.from(photo.image));
  });
  app.put(path, ...guard, async (req: Request, res: Response) => {
    // A JPEG starts ff d8; anything else, or a body the raw parser left alone, is refused.
    if (!Buffer.isBuffer(req.body) || !req.body.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))) { res.status(400).json({ error: 'Send the photo as a JPEG.' }); return; }
    const image = Buffer.from(req.body), patient_id = String(req.params.id);
    await prisma.patient.findUniqueOrThrow({ where: { id: patient_id } });
    const kept = await photos.upsert({ where: { patient_id }, create: { patient_id, image }, update: { image }, select: { updated_at: true } });
    res.json({ kept: kept.updated_at });
  });
  app.delete(path, ...guard, async (req: Request, res: Response) => {
    await photos.deleteMany({ where: { patient_id: String(req.params.id) } });
    res.json({ ok: true });
  });
}
/**
 * The doctor's paper, kept with the stay (#1428). Admin only, on every verb: a therapist's account, a private link and
 * the public API never reach it. A photo is kept without what the phone wrote in it; a PDF as pictures of its pages.
 */
const MOST_KEPT = 20;
app.get('/patients/:id/prescriptions', requireAdmin, async (req: Request, res: Response) => {
  const pages = await prisma.prescriptionPage.findMany({ where: { patient_id: String(req.params.id) }, select: { id: true, stay_id: true, added_by: true, created_at: true }, orderBy: { created_at: 'asc' } });
  res.json(pages);
});
app.post('/patients/:id/prescriptions', requireAdmin, async (req: Request, res: Response) => {
  const { stay } = z.object({ stay: z.string().uuid() }).parse(req.query);
  const patient_id = String(req.params.id);
  if (!(req.body instanceof Buffer)) { res.status(400).json({ error: 'Send a photo or a PDF.' }); return; }
  const file = Buffer.from(req.body);
  if (!readable(file)) { res.status(400).json({ error: 'Send a photo or a PDF.' }); return; }
  if (!isPdf(file) && file.length > 3_000_000) { res.status(413).json({ error: 'That photo is too large: 3 MB at most.' }); return; }
  if (!(await prisma.patientStay.count({ where: { id: stay, patient_id } }))) { res.status(404).json({ error: 'Stay not found' }); return; }
  const got = isPdf(file) ? await oneAtATime(() => pagesOf(file)).catch(() => undefined) : { done: [bareJpeg(file)].filter((x) => x !== null) };
  if (got === null) { res.status(409).json({ reason: 'BUSY', error: 'Another file is being read. Try again in a moment.' }); return; }
  if (typeof got?.done === 'number' && got.done > MAX_PAGES) { res.status(400).json({ error: `That PDF has ${got.done} pages. ${MAX_PAGES} at most.` }); return; }
  const pages = Array.isArray(got?.done) ? got.done : [];
  if (!pages.length) { res.status(422).json({ error: 'That file could not be opened.' }); return; }
  if ((await prisma.prescriptionPage.count({ where: { patient_id, stay_id: stay } })) + pages.length > MOST_KEPT) { res.status(409).json({ error: `${MOST_KEPT} pages are kept for one stay. Remove one first.` }); return; }
  const added_by = req.user?.name || req.user?.email || 'the admin';
  const ids = pages.map(() => randomUUID());
  // A moment apart, so the pages of one PDF stay in order.
  const now = Date.now();
  await prisma.prescriptionPage.createMany({ data: pages.map((image, i) => ({ id: ids[i], patient_id, stay_id: stay, image, added_by, created_at: new Date(now + i) })) });
  res.status(201).json({ ids });
});
/** What a printed one says, for the sheet to fill and a person to check (#1428). Saves nothing, says nothing in the logs. */
app.post('/patients/:id/prescriptions/read', requireAdmin, async (req: Request, res: Response) => {
  if (!(req.body instanceof Buffer)) { res.status(400).json({ error: 'Send a photo or a PDF.' }); return; }
  const file = Buffer.from(req.body);
  if (!readable(file)) { res.status(400).json({ error: 'Send a photo or a PDF.' }); return; }
  const [patient, therapies, diets] = await Promise.all([
    prisma.patient.findUnique({ where: { id: String(req.params.id) }, select: { name: true } }),
    prisma.therapy.findMany({ where: { is_active: true, is_consultation: false }, select: { id: true, name: true, once_per_course: true, before_purification: true } }),
    // A purification's diets are dated by its course, never by a paper.
    prisma.dietTemplate.findMany({ where: { is_active: true, OR: [{ purpose: null }, { purpose: 'everyday' }] }, select: { id: true, name: true } }),
  ]);
  if (!patient) { res.status(404).json({ error: inWords('Patient not found') }); return; }
  const read = await oneAtATime(() => paperIn(file, therapies.map((t) => ({ id: t.id, name: t.name, by_doctor: t.once_per_course || t.before_purification })), diets)).catch(() => undefined);
  if (read === null) { res.status(409).json({ reason: 'BUSY', error: 'Another file is being read. Try again in a moment.' }); return; }
  if (!read) { res.status(422).json({ error: 'That could not be read.' }); return; }
  const { named, ...paper } = read.done;
  res.json({ ...paper, not_theirs: named && !couldBe(named, patient.name) ? named : null });
});
app.get('/patients/:id/prescriptions/:page', requireAdmin, async (req: Request, res: Response) => {
  const page = await prisma.prescriptionPage.findFirst({ where: { id: String(req.params.page), patient_id: String(req.params.id) } });
  if (!page) { res.status(404).json({ error: 'No page kept.' }); return; }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(Buffer.from(page.image));
});
app.delete('/patients/:id/prescriptions/:page', requireAdmin, async (req: Request, res: Response) => {
  const { count } = await prisma.prescriptionPage.deleteMany({ where: { id: String(req.params.page), patient_id: String(req.params.id) } });
  if (!count) { res.status(404).json({ error: 'No page kept.' }); return; }
  res.json({ ok: true });
});
app.post('/patients/:id/link', requireAdmin, async (req: Request, res: Response) => {
  const p = await prisma.patient.findUniqueOrThrow({ where: { id: String(req.params.id) } });
  const token = p.link_token && req.query.renew !== '1' && !(await linkLapsed(p.id, prisma)) ? p.link_token : (await prisma.patient.update({ where: { id: p.id }, data: { link_token: newLinkToken() } })).link_token;
  res.json({ token, phone: p.phone });
});

// Team, read by day (#351): a week from start, each person's hours and booking a day.
app.get('/staff-week', async (req: Request, res: Response) => {
  const start = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.start);
  res.json(await staffWeek(start, prisma));
});

/** What needs the admin (#288): the rules with today's counts, and the patient and team items of those that are on. */
app.get('/attention', async (req: Request, res: Response) => {
  const date = req.query.date ? String(req.query.date).slice(0, 10) : undefined;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) { res.status(400).json({ error: 'date=YYYY-MM-DD required' }); return; }
  res.json(await attentionFor(prisma, date));
});
/** Only what the admin changed is kept; `{}` puts every rule back to its default (Reset). */
/**
 * "Set diet for 41 arriving today" (#942): the plan goes to every guest the rule
 * "No diet plan" names for that day, worked out here and not by the screen.
 * Returns the new segment ids; Undo deletes exactly those.
 */
app.post('/attention/diet', async (req: Request, res: Response) => {
  const body = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), template_id: z.string().uuid() }).parse(req.body);
  if (!(await prisma.dietTemplate.findUnique({ where: { id: body.template_id } }))) { res.status(400).json({ error: 'That plan does not exist.' }); return; }
  const ids = [...new Set((await attentionFor(prisma, body.date)).items.filter((i) => i.rule === 'no_diet' && i.patient_id).map((i) => i.patient_id!))];
  let count = 0;
  for (const id of ids) if ('ok' in await startDietFrom(id, body.date, body.template_id, prisma)) count++;
  const segs = await prisma.dietPlanSegment.findMany({ where: { patient_id: { in: ids }, start_date: new Date(`${body.date}T00:00:00.000Z`), template_id: body.template_id }, select: { id: true } });
  res.json({ count, segment_ids: segs.map((x) => x.id) });
});
app.post('/attention/diet/undo', async (req: Request, res: Response) => {
  const body = z.object({ segment_ids: z.array(z.string().uuid()).max(500) }).parse(req.body);
  res.json({ removed: (await prisma.dietPlanSegment.deleteMany({ where: { id: { in: body.segment_ids } } })).count });
});
app.put('/attention/rules', requireAdmin, async (req: Request, res: Response) => {
  const parsed = changesSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid rules' }); return; }
  await prisma.settings.update({ where: { id: 'singleton' }, data: { attention_rules: parsed.data } });
  res.json(await attentionFor(prisma));
});

app.get('/staff-day', async (req: Request, res: Response) => {
  const date = String(req.query.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { res.status(400).json({ error: 'date=YYYY-MM-DD required' }); return; }
  res.json(staffDay(await loadDay(new Date(date), prisma)));
});

/** Which days of a week are full, and from when (#979), for the line under the week. */
app.get('/day-full', async (req: Request, res: Response) => {
  const from = String(req.query.from || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) { res.status(400).json({ error: 'from=YYYY-MM-DD required' }); return; }
  const out: { date: string; full_from: string; why: string }[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(`${from}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + i);
    const full = fullFrom(await loadDay(d, prisma));
    if (full) out.push({ date: d.toISOString().slice(0, 10), full_from: full.from, why: full.why });
  }
  res.json({ days: out });
});

/** The same thing for the first load, where nothing has been decided yet. */
app.get('/day-check', async (req: Request, res: Response) => {
  const date = String(req.query.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { res.status(400).json({ error: 'date=YYYY-MM-DD required' }); return; }
  res.json(await checkDay(new Date(date), prisma));
});

/**
 * Which of the coming days have something wrong, for the "check the next 30
 * days?" line. Dates to jump to, not a month of cards.
 */
app.get('/day-check/upcoming', async (req: Request, res: Response) => {
  const from = String(req.query.from || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) { res.status(400).json({ error: 'from=YYYY-MM-DD required' }); return; }
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 60);
  // Only what the server would refuse. A resident with nothing booked three
  // weeks out is not news — the day has not been built yet — and counting those
  // would put "40 things" on every future day and say nothing.
  const out: { date: string; count: number; headline: string | null }[] = [];
  for (let i = 1; i <= days; i++) {
    const d = new Date(from);
    d.setDate(d.getDate() + i);
    const check = await checkDay(d, prisma, { withFixes: false });
    const blocking = check.problems.filter((p) => p.problem_class === 'blocking');
    if (blocking.length > 0) out.push({ date: check.date, count: blocking.length, headline: headlineFor(blocking) });
  }
  res.json({ from, days, days_with_problems: out });
});

/** One plan for every day an absence covers (#695), written only when accepted through /day-check/accept. */
app.get('/day-check/range', async (req: Request, res: Response) => {
  const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse(req.query);
  if (!q.success || q.data.to < q.data.from) { res.status(400).json({ error: 'from and to=YYYY-MM-DD required' }); return; }
  res.json(await planRange(q.data.from, q.data.to, prisma));
});

/** The admin's answer to "N treatments are booked on a closed day": move them to the next open day (#940). One Undo per batch, through /replan/undo. */
app.post('/day-check/move-closed', async (req: Request, res: Response) => {
  const body = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.body);
  res.json(await moveOffClosedDays(body.date, body.date, prisma));
});

/** Other ways to place one treatment, when the admin does not like the row. */
app.get('/day-check/options', async (req: Request, res: Response) => {
  const date = String(req.query.date || '').slice(0, 10);
  const id = String(req.query.appointment_id || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !id) { res.status(400).json({ error: 'date and appointment_id required' }); return; }
  res.json({ options: await rowOptions(id, new Date(date), prisma) });
});

/**
 * Write the plan the admin confirmed: one batch, one Undo. Every move is put
 * through the same guard a booking goes through, because the plan was worked out
 * a moment ago and the day may have moved since.
 */
app.post('/day-check/accept', async (req: Request, res: Response) => {
  const body = z.object({ date: z.string(), moves: z.array(pinSchema) }).parse(req.body);
  const done = await acceptPlan(body.moves as Pin[], prisma);
  if ('missing' in done) { res.status(404).json({ error: 'Appointment not found' }); return; }
  if ('conflict' in done) { res.status(409).json(done.conflict); return; }
  res.json(done);
});

/** A lighter day: what the guest has that day and where each could go, then the ones the person takes off. */
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
app.get('/patients/:id/lighter-day', async (req: Request, res: Response) => {
  const { date } = z.object({ date: isoDay }).parse(req.query);
  res.json((await lighterChoices(String(req.params.id), date, prisma)).map(({ appt, later }) => ({ id: appt.id, start_time: appt.start_time, therapy_name: appt.Therapy.name, later: later?.date ?? null })));
});
app.post('/patients/:id/lighter-day', async (req: Request, res: Response) => {
  const b = z.object({ date: isoDay, off: z.array(z.string().uuid()).min(1).max(40), cancel: z.boolean().default(false) }).parse(req.body);
  const done = await lightenDay(String(req.params.id), b.date, b.off, b.cancel, prisma);
  if (!done) { res.status(409).json({ message: 'Nothing was changed: their day has changed since you opened this. Look again and choose.' }); return; }
  res.json(done);
});

app.post('/replan', async (req: Request, res: Response) => {
  const schema = z.object({ staff_id: z.string().uuid(), date: z.string(), apply: z.boolean().optional() });
  const body = schema.parse(req.body);
  res.json(await replanStaffDay(body.staff_id, new Date(body.date), prisma, { apply: body.apply }));
});

app.post('/replan/undo', async (req: Request, res: Response) => {
  const body = z.object({ batch_id: z.string().uuid(), anyway: z.boolean().optional() }).parse(req.body);
  const result = await undoReplan(body.batch_id, prisma, { anyway: body.anyway });
  if (!result) { res.status(404).json({ error: 'Nothing to undo' }); return; }
  if ('changed_since' in result) { res.status(409).json(CHANGED_SINCE); return; }
  res.json(result);
});

/** After a fix (#1427): whose day it changed, with their links, and who is still without cover. Nothing is sent from here. */
app.post('/replan/tell', requireAdmin, async (req: Request, res: Response) => {
  const body = z.object({ batches: z.array(z.string().uuid()).max(50), dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(31).default([]) }).parse(req.body);
  res.json(await whoToTell(body.batches, body.dates, prisma));
});

/** What the replan did on a date, for the warning at the top of the dashboard. */
app.get('/replan/summary', async (req: Request, res: Response) => {
  const date = String(req.query.date || '').slice(0, 10);
  const rows = await prisma.auditLog.findMany({ where: { action: 'replan' }, orderBy: { timestamp: 'desc' }, take: 50 });
  const forDate = rows.filter((r) => (r.old_value as { date?: string } | null)?.date === date);
  res.json(forDate.map((r) => ({ batch_id: r.id, at: r.timestamp, ...(r.new_value as object) })));
});

app.get('/timeoff', getTimeOffHandler);
// India's public holidays, for the Leave screen to offer as centre-closed days.
app.get('/holidays/india', (_req: Request, res: Response) => { res.json(indiaHolidays); });
// The consequence line under a leave (#285 story 9): how many treatments the days would leave without their therapist.
// What marking something not available affects, before the tap (#695): treatments for a person, room, therapy or guest; one or several of a kind.
app.get('/timeoff/impact', async (req: Request, res: Response) => {
  const hm = z.string().regex(/^\d{2}:\d{2}$/);
  const q = z.object({
    type: z.enum(['staff', 'room', 'therapy', 'patient', 'center']),
    ids: z.string().transform((v) => v.split(',')).pipe(z.array(z.string().uuid()).min(1).max(100)).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), after: hm.optional(), before: hm.optional(),
  }).parse(req.query);
  if (q.type !== 'center' && !q.ids) { res.status(400).json({ error: 'ids required' }); return; }
  const ids = q.ids ?? [];
  const who: Prisma.AppointmentWhereInput = q.type === 'center' ? {} : q.type === 'staff' ? { OR: [{ staff_id: { in: ids } }, { co_staff_ids: { hasSome: ids } }] }
    : q.type === 'room' ? { room_id: { in: ids } } : q.type === 'therapy' ? { therapy_id: { in: ids } } : { patient_id: { in: ids } };
  const rows = await prisma.appointment.findMany({
    where: { ...HAPPENING, scheduled_date: { gte: new Date(`${q.from}T00:00:00.000Z`), lte: new Date(`${q.to}T00:00:00.000Z`) }, ...who },
    select: { start_time: true, duration_minutes: true },
  });
  // In late or leaving early (#571): only the treatments that overlap the hours away.
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  res.json({ treatments: rows.filter((a) => (!q.before || min(a.start_time) < min(q.before)) && (!q.after || min(a.start_time) + a.duration_minutes > min(q.after))).length });
});
app.post('/timeoff', createTimeOffHandler);
app.delete('/timeoff/:id', deleteTimeOffHandler);
app.put('/timeoff/:id', updateTimeOffHandler);

// Aliases for backward compatibility
app.get('/holidays', getTimeOffHandler);
app.post('/holidays', createTimeOffHandler);
app.delete('/holidays/:id', deleteTimeOffHandler);
app.put('/holidays/:id', updateTimeOffHandler);

// Diet Plans
// A DietPlan date is midnight UTC of the calendar day, as the day sheet and the
// seed store it. Accept only YYYY-MM-DD so no time of day can shift the day and
// leave an entry the UI shows but the sheet never prints.
const dietDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

app.get('/dietplans', async (req: Request, res: Response) => {
  const patient_id = req.query.patient_id as string | undefined;
  const date = req.query.date === undefined ? undefined : dietDate.parse(req.query.date);
  const where: Prisma.DietPlanWhereInput = {};
  if (patient_id) where.patient_id = patient_id;
  if (date) where.date = new Date(date);
  res.json(await prisma.dietPlan.findMany({ where }));
});

// Writes one meal for one day. An empty description removes it, so the plan
// applies again. created_by is whoever is signed in, never what the body says.
app.post('/dietplans', async (req: Request, res: Response) => {
  const schema = z.object({
    patient_id: z.string().uuid(),
    date: dietDate,
    /** The same meal on every day up to this one (#982); the answer then lists what was there, for Undo. */
    until: dietDate.optional(),
    meal_time: z.enum(['breakfast','lunch','dinner','snacks']),
    description: z.string().trim().max(500),
    instructions: z.string().trim().max(500).optional(),
  });
  const body = schema.parse(req.body);
  const days: Date[] = [];
  for (let d = new Date(body.date); d <= new Date(body.until ?? body.date) && days.length < 62; d = new Date(d.getTime() + 86400000)) days.push(d);
  const where = { patient_id: body.patient_id, meal_time: body.meal_time, date: { in: days } };
  const previous = (await prisma.dietPlan.findMany({ where })).map((r) => ({ date: r.date.toISOString().slice(0, 10), description: r.description, instructions: r.instructions }));
  const fields = { description: body.description, instructions: body.instructions || null, created_by: req.user!.id };
  await prisma.$transaction(async (tx) => {
    await tx.dietPlan.deleteMany({ where });
    if (body.description) await tx.dietPlan.createMany({ data: days.map((date) => ({ patient_id: body.patient_id, meal_time: body.meal_time, date, ...fields })) });
  });
  res.status(201).json({ days: days.length, previous });
});

// Diet Plan Segments
app.get('/dietplans/segments', async (req: Request, res: Response) => {
  const patient_id = req.query.patient_id as string | undefined;
  const from = req.query.from as string | undefined;
  const to = req.query.to as string | undefined;
  const where: Prisma.DietPlanSegmentWhereInput = {};
  if (patient_id) where.patient_id = patient_id;
  if (from || to) {
    const fromD = from ? new Date(from) : undefined;
    const toD = to ? new Date(to) : undefined;
    where.AND = [
      fromD ? { end_date: { gte: fromD } } : {},
      toD ? { start_date: { lte: toD } } : {},
    ];
  }
  const data = await prisma.dietPlanSegment.findMany({ where, orderBy: { start_date: 'asc' } });
  res.json(data);
});

app.post('/dietplans/segments', async (req: Request, res: Response) => {
  const schema = z.object({
    patient_id: z.string().uuid(),
    start_date: z.string(),
    end_date: z.string(),
    template_id: z.string().uuid().optional(),
    overrides: z.record(z.string(), z.any()).optional(),
    template_label: z.string().optional(),
    therapy_ids: z.array(z.string()).default([]),
    description: z.string().optional(),
  });
  const body = schema.parse(req.body);
  const seg = await prisma.dietPlanSegment.create({ data: {
    patient_id: body.patient_id,
    start_date: new Date(body.start_date),
    end_date: new Date(body.end_date),
    template_id: body.template_id ?? undefined,
    overrides: body.overrides ?? undefined,
    template_label: body.template_label ?? undefined,
    therapy_ids: body.therapy_ids ?? [],
    description: body.description ?? undefined,
  } });
  res.status(201).json(seg);
});

app.put('/dietplans/segments/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  const schema = z.object({
    start_date: z.string().optional(),
    end_date: z.string().optional(),
    template_id: z.string().uuid().optional().nullable(),
    overrides: z.record(z.string(), z.any()).optional().nullable(),
    template_label: z.string().optional().nullable(),
    therapy_ids: z.array(z.string()).optional(),
    description: z.string().optional().nullable(),
    patient_id: z.string().uuid().optional(),
  });
  const body = schema.parse(req.body);
  const seg = await prisma.dietPlanSegment.update({ where: { id }, data: {
    patient_id: body.patient_id ?? undefined,
    start_date: body.start_date ? new Date(body.start_date) : undefined,
    end_date: body.end_date ? new Date(body.end_date) : undefined,
    template_id: body.template_id === null ? null : body.template_id ?? undefined,
    overrides: body.overrides === null ? Prisma.JsonNull : body.overrides ?? undefined,
    template_label: body.template_label ?? undefined,
    therapy_ids: body.therapy_ids ?? undefined,
    description: body.description ?? undefined,
  } });
  res.json(seg);
});

app.delete('/dietplans/segments/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  await prisma.dietPlanSegment.delete({ where: { id } });
  res.status(204).end();
});

// Program Events (Daily Program)
app.get('/program-events', async (req: Request, res: Response) => {
  const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().parse(req.query.date || undefined);
  if (!date) {
    const all = await prisma.programEvent.findMany();
    res.json(all);
    return;
  }
  const d = new Date(date);
  const all = await loadEvents(prisma, d, d);
  // Every hour: a sitting at 5:30 is a class.
  const items = all.filter((e) => eventHitsDay(e, d)).sort((a, b) => (a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : 0));
  res.json(items);
});

/**
 * Refuses an event that would put a therapist in two places at once, or two things in one room. Only
 * clashes the save would add count, so editing the name or notes of an event
 * never fails over something that was already there.
 */
async function eventClashRefusal(next: EventRow, before: EventRow | null): Promise<{ error: string; clashes: unknown[] } | null> {
  // The centre's day, not the machine's (#732): in UTC a Sydney morning is still yesterday.
  const appts = await prisma.appointment.findMany({ where: { scheduled_date: await fromToday(), ...HAPPENING } });
  const from = (await fromToday()).gte;
  // A class by day of stay runs on many days, one for each stay or group it meets.
  const hits = async (e: EventRow) => (await loadProgramme(prisma, from, undefined, [e as ProgramEvent])).events.flatMap((x) => eventClashes(x, appts));
  const old = new Set(before ? (await hits(before)).map((a) => a.id) : []);
  const clashes = [...new Map((await hits(next)).filter((a) => !old.has(a.id)).map((a) => [a.id, a])).values()];
  if (clashes.length === 0) return null;
  const [staff, patients, therapies] = await Promise.all([prisma.staff.findMany(), prisma.patient.findMany(), prisma.therapy.findMany()]);
  const name = (list: { id: string; name: string }[], id: string | null) => list.find((x) => x.id === id)?.name || '';
  const lines = clashes
    .sort((m, n) => +m.scheduled_date - +n.scheduled_date || m.start_time.localeCompare(n.start_time))
    .map((a) => `${name(staff, a.staff_id)} has ${name(patients, a.patient_id)}, ${name(therapies, a.therapy_id)} at ${a.start_time} on ${a.scheduled_date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '')}`);
  const shown = lines.slice(0, 5).join('; ');
  const more = lines.length > 5 ? `; and ${lines.length - 5} more` : '';
  return {
    error: inWords(`This would double-book a therapist or a room: ${shown}${more}. Move those treatments first, or change the therapist, room or time.`),
    clashes: clashes.map((a) => ({ appointment_id: a.id, date: a.scheduled_date, start_time: a.start_time, staff_id: a.staff_id })),
  };
}

app.post('/program-events', async (req: Request, res: Response) => {
  const schema = z.object({
    date: z.string().optional().nullable(),
    start_date: z.string().optional().nullable(),
    end_date: z.string().optional().nullable(),
    start_time: z.string(),
    end_time: z.string(),
    activity_name: z.string(),
    room_id: z.string().optional().nullable(),
    staff_id: z.string().optional().nullable(),
    required_amenities: z.array(z.string()).optional(),
    notes: z.string().optional().nullable(),
    recurrence: z.string().optional().nullable(),
    weekdays: z.array(z.string()).optional().nullable(),
    audience: z.string().optional().nullable(),
    patients_scope: z.enum(['all','none','custom','group']).optional().nullable(),
    patient_ids: z.array(z.string()).optional(),
    staff_scope: z.enum(['all','none','custom']).optional().nullable(),
    staff_ids: z.array(z.string()).optional(),
    is_optional: z.boolean().optional(),
    from_day: stayDay, to_day: stayDay,
  }).refine(daysInOrder, 'The first day must come before the last');
  const body = schema.parse(req.body);
  const refusal = await eventClashRefusal({
    date: body.date ? new Date(body.date) : null,
    start_date: body.start_date ? new Date(body.start_date) : null,
    end_date: body.end_date ? new Date(body.end_date) : null,
    start_time: body.start_time, end_time: body.end_time, activity_name: body.activity_name,
    recurrence: body.recurrence || null, weekdays: body.weekdays || [],
    staff_id: body.staff_id || null, staff_scope: body.staff_scope || null, staff_ids: body.staff_ids || [], room_id: body.room_id || null,
    from_day: body.from_day ?? null, to_day: body.to_day ?? null, patients_scope: body.patients_scope || null, patient_ids: body.patient_ids || [], group_name: null,
  } as EventRow, null);
  if (refusal) { res.status(409).json(refusal); return; }
  const data = await prisma.programEvent.create({ data: {
    date: body.date ? new Date(body.date) : null,
    start_date: body.start_date ? new Date(body.start_date) : null,
    end_date: body.end_date ? new Date(body.end_date) : null,
    start_time: body.start_time,
    end_time: body.end_time,
    activity_name: body.activity_name,
    room_id: body.room_id || null,
    staff_id: body.staff_id || null,
    required_amenities: body.required_amenities || [],
    notes: body.notes || null,
    recurrence: body.recurrence || null,
    weekdays: body.weekdays || [],
    audience: body.audience || null,
    patients_scope: body.patients_scope || null,
    patient_ids: body.patient_ids || [],
    staff_scope: body.staff_scope || null,
    staff_ids: body.staff_ids || [],
    is_optional: body.is_optional ?? false,
    from_day: body.from_day ?? null,
    to_day: body.to_day ?? null,
  } });
  res.status(201).json(data);
});

app.put('/program-events/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  const schema = z.object({
    date: z.string().optional().nullable(),
    start_date: z.string().optional().nullable(),
    end_date: z.string().optional().nullable(),
    start_time: z.string().optional(),
    end_time: z.string().optional(),
    activity_name: z.string().optional(),
    room_id: z.string().optional().nullable(),
    staff_id: z.string().optional().nullable(),
    required_amenities: z.array(z.string()).optional(),
    notes: z.string().optional().nullable(),
    recurrence: z.string().optional().nullable(),
    weekdays: z.array(z.string()).optional().nullable(),
    audience: z.string().optional().nullable(),
    patients_scope: z.enum(['all','none','custom','group']).optional().nullable(),
    patient_ids: z.array(z.string()).optional(),
    staff_scope: z.enum(['all','none','custom']).optional().nullable(),
    staff_ids: z.array(z.string()).optional(),
    is_optional: z.boolean().optional(),
    from_day: stayDay, to_day: stayDay,
  }).refine(daysInOrder, 'The first day must come before the last');
  const body = schema.parse(req.body);
  const before = await prisma.programEvent.findUnique({ where: { id } });
  if (!before) { res.status(404).json({ error: 'Event not found' }); return; }
  const pick = <T,>(v: T | undefined, old: T) => (v === undefined ? old : v);
  const date = (v: string | null | undefined, old: Date | null) => (v === undefined ? old : v ? new Date(v) : null);
  const refusal = await eventClashRefusal({
    date: date(body.date, before.date),
    start_date: date(body.start_date, before.start_date),
    end_date: date(body.end_date, before.end_date),
    start_time: pick(body.start_time, before.start_time),
    end_time: pick(body.end_time, before.end_time),
    activity_name: pick(body.activity_name, before.activity_name),
    recurrence: pick(body.recurrence, before.recurrence),
    weekdays: body.weekdays === null ? [] : pick(body.weekdays, before.weekdays),
    staff_id: pick(body.staff_id, before.staff_id) || null,
    staff_scope: pick(body.staff_scope, before.staff_scope),
    staff_ids: pick(body.staff_ids, before.staff_ids),
    room_id: pick(body.room_id, before.room_id) || null,
    from_day: pick(body.from_day, before.from_day), to_day: pick(body.to_day, before.to_day),
    patients_scope: pick(body.patients_scope, before.patients_scope), patient_ids: pick(body.patient_ids, before.patient_ids), group_name: before.group_name,
  } as EventRow, before);
  if (refusal) { res.status(409).json(refusal); return; }
  const data = await prisma.programEvent.update({ where: { id }, data: {
    date: body.date === undefined ? undefined : (body.date ? new Date(body.date) : null),
    start_date: body.start_date === undefined ? undefined : (body.start_date ? new Date(body.start_date) : null),
    end_date: body.end_date === undefined ? undefined : (body.end_date ? new Date(body.end_date) : null),
    start_time: body.start_time,
    end_time: body.end_time,
    activity_name: body.activity_name,
    room_id: body.room_id === undefined ? undefined : (body.room_id || null),
    staff_id: body.staff_id === undefined ? undefined : (body.staff_id || null),
    required_amenities: body.required_amenities,
    notes: body.notes === undefined ? undefined : (body.notes || null),
    recurrence: body.recurrence === undefined ? undefined : (body.recurrence || null),
    weekdays: body.weekdays === null ? [] : body.weekdays,
    audience: body.audience === undefined ? undefined : (body.audience || null),
    patients_scope: body.patients_scope === undefined ? undefined : (body.patients_scope || null),
    patient_ids: body.patient_ids,
    staff_scope: body.staff_scope === undefined ? undefined : (body.staff_scope || null),
    staff_ids: body.staff_ids,
    is_optional: body.is_optional,
    from_day: body.from_day,
    to_day: body.to_day,
  } });
  res.json(data);
});

app.delete('/program-events/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  await prisma.programEvent.delete({ where: { id } });
  res.status(204).end();
});

// Daily Schedule PDF. Without `staff_id` this is the centre sheet pinned to the
// notice board; with it, the same day as a therapist rota, filtered to one
// person for whoever works off-site.
app.get('/daily-schedule-pdf', async (req: Request, res: Response) => {
  const date = req.query.date as string | undefined;
  const staffId = typeof req.query.staff_id === 'string' && req.query.staff_id ? req.query.staff_id : undefined;
  const view = staffId ? 'therapist' : String(req.query.view ?? 'residents');
  if (!date) { res.status(400).json({ error: 'Missing date' }); return; }
  type Kind = 'residents' | 'therapist' | 'doctor' | 'kitchen' | 'rooms';
  const make = (kind: Kind) => kind === 'rooms' ? generateGuestRoomsSheetPdf(date, prisma)
    : kind === 'kitchen' ? generateKitchenSheetPdf(date, prisma)
    : kind === 'therapist' || kind === 'doctor' ? generateTherapistRotaPdf(date, prisma, staffId, kind)
    : generateDailySchedulePdf(date, prisma);
  const file: Record<Kind | 'all', string> = { residents: 'daily-schedule', therapist: 'therapist-rota', doctor: 'doctor-rota', kitchen: 'kitchen-sheet', rooms: 'guest-rooms', all: 'all-sheets' };
  try {
    // "Print all sheets" (#1030): one PDF, each sheet from its own first page; guest rooms only where the centre has them.
    const kinds: Kind[] = view === 'all'
      ? ['residents', 'therapist', 'doctor', 'kitchen', ...(await prisma.guestRoom.count() ? ['rooms' as const] : [])]
      : [(view === 'patient' ? 'residents' : view) as Kind].filter((k) => k in file);
    if (!kinds.length) kinds.push('residents');
    const made = await Promise.all(kinds.map(make));
    // The centre's own sheets are kept as printed, replacing that day's earlier copy.
    if (!staffId && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      for (const [i, kind] of kinds.entries()) {
        const data = { pdf: Buffer.from(made[i]), printed_at: new Date() };
        await prisma.printedSheet.upsert({ where: { date_kind: { date, kind } }, update: data, create: { date, kind, ...data } });
      }
      if (kinds.includes('residents')) await prisma.settings.updateMany({ where: { first_sheet_at: null, demo_data: false }, data: { first_sheet_at: new Date() } });
      const cutoff = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
      await prisma.printedSheet.deleteMany({ where: { date: { lt: cutoff } } });
    }
    let pdf = made[0];
    if (made.length > 1) {
      const all = await PDFLib.create();
      for (const one of made) {
        const src = await PDFLib.load(one);
        for (const page of await all.copyPages(src, src.getPageIndices())) all.addPage(page);
      }
      pdf = Buffer.from(await all.save());
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="ayurcalm-${file[view === 'all' ? 'all' : kinds[0]]}-${date}.pdf"`);
    res.send(pdf);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Failed to generate PDF';
    res.status(500).json({ error: message });
  }
});

app.get('/records-pdf', async (req: Request, res: Response) => {
  const { month } = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).parse(req.query);
  const pdf = await generateRecordsPdf(month, prisma);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="records-${month}.pdf"`);
  res.send(pdf);
});

// Printed sheets (#145): the copies kept above, newest day first.
app.get('/printed-sheets', async (_req: Request, res: Response) => {
  res.json(await prisma.printedSheet.findMany({ select: { date: true, kind: true, printed_at: true }, orderBy: [{ date: 'desc' }, { kind: 'asc' }] }));
});
app.get('/printed-sheets/streak', async (_req: Request, res: Response) => {
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const rows = await prisma.printedSheet.findMany({ select: { date: true } });
  res.json({ days: printStreak(rows.map((r) => r.date), centreClock(settings?.timezone || 'Asia/Kolkata').date) });
});
app.get('/printed-sheets/:date/:kind', async (req: Request, res: Response) => {
  const row = await prisma.printedSheet.findUnique({ where: { date_kind: { date: String(req.params.date), kind: String(req.params.kind) } } });
  if (!row) { res.status(404).json({ error: 'No printed copy for that day' }); return; }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="printed-${row.kind}-${row.date}.pdf"`);
  res.send(Buffer.from(row.pdf));
});

// Appointments
app.get('/appointments', async (req: Request, res: Response) => {
  const date = req.query.date as string | undefined;
  const staff_id = req.query.staff_id as string | undefined;
  const patient_id = req.query.patient_id as string | undefined;
  const room_id = req.query.room_id as string | undefined;
  const therapy_id = req.query.therapy_id as string | undefined;
  const where: Prisma.AppointmentWhereInput = {};
  if (date) where.scheduled_date = new Date(date);
  // A week in one call, for the week strip (#416).
  const range = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse(req.query);
  if (!date && range.success) where.scheduled_date = { gte: new Date(`${range.data.from}T00:00:00.000Z`), lte: new Date(`${range.data.to}T00:00:00.000Z`) };
  // A therapist's appointments include the ones they assist on.
  if (staff_id) where.OR = [{ staff_id }, { co_staff_ids: { has: staff_id } }];
  if (patient_id) where.patient_id = patient_id;
  if (room_id) where.room_id = room_id;
  if (therapy_id) where.therapy_id = therapy_id;
  const data = await prisma.appointment.findMany({ where });
  if (!date) { res.json(data); return; }
  const dayKey = ymdInTZ(new Date(date));
  const filtered = data.filter((a) => ymdInTZ(new Date(a.scheduled_date)) === dayKey);
  res.json(filtered);
});

// "Report a problem or an idea" (#818): on a centre we host, the words reach the maintainer's morning;
// anywhere else forwarded is false and the screen opens WhatsApp with them instead.
app.post('/feedback', async (req: Request, res: Response) => {
  const { text } = z.object({ text: z.string().trim().min(1).max(2000) }).parse(req.body);
  if (!process.env.FEEDBACK_URL) { res.json({ forwarded: false }); return; }
  const centre = (await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { centre_name: true } }))?.centre_name || '';
  const ok = await fetch(process.env.FEEDBACK_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Feedback-Key': process.env.FEEDBACK_KEY || '' },
    body: JSON.stringify({ centre, from: req.user!.email, text }), signal: AbortSignal.timeout(5000),
  }).then((r) => r.ok, () => false);
  res.json({ forwarded: ok });
});

app.post('/appointments', async (req: Request, res: Response) => {
  try {
    const result = await autoSchedule(req.body, prisma);
    if (result.success) {
      res.status(201).json(result);
    } else if (result.conflicts?.reason === 'SCHEDULER_TIMEOUT' || result.conflicts?.reason === 'DB_TIMEOUT') {
      res.status(408).json(result);
    } else {
      res.status(409).json(result);
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unknown error';
    res.status(400).json({ error: message });
  }
});

app.put('/appointments/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  const schema = z.object({
    scheduled_date: z.string().optional(),
    start_time: z.string().optional(),
    duration_minutes: z.number().int().positive().optional(),
    staff_id: z.string().uuid().nullable().optional(),
    co_staff_ids: z.array(z.string().uuid()).optional(),
    room_id: z.string().uuid().nullable().optional(),
    status: z.enum(['pending','confirmed','completed','cancelled','rescheduled','no_show']).optional(),
    notes: z.string().optional(),
    patient_id: z.string().uuid().optional(),
    therapy_id: z.string().uuid().optional(),
    /** Undo sends the time it last saw: changed since on another phone, it asks first (#900). */
    if_unchanged_since: z.string().optional(),
  });
  const { if_unchanged_since, ...body } = schema.parse(req.body);
  const existing = await prisma.appointment.findUnique({ where: { id: String(id) } });
  if (!existing) { res.status(404).json({ error: 'Appointment not found' }); return; }
  if (if_unchanged_since && existing.updated_at.toISOString() !== if_unchanged_since) {
    res.status(409).json(CHANGED_SINCE);
    return;
  }

  const candidate = {
    id: String(id),
    scheduled_date: body.scheduled_date ? new Date(body.scheduled_date) : existing.scheduled_date,
    start_time: body.start_time ?? existing.start_time,
    duration_minutes: body.duration_minutes ?? existing.duration_minutes,
    staff_id: body.staff_id !== undefined ? body.staff_id : existing.staff_id,
    co_staff_ids: body.co_staff_ids ?? existing.co_staff_ids,
    room_id: body.room_id !== undefined ? body.room_id : existing.room_id,
    patient_id: body.patient_id ?? existing.patient_id,
    therapy_id: body.therapy_id ?? existing.therapy_id,
  };

  // Cancelling or completing a treatment moves nobody, so it is never refused.
  const movesIt = body.scheduled_date || body.start_time || body.duration_minutes || body.staff_id !== undefined || body.co_staff_ids !== undefined || body.room_id !== undefined;
  if (movesIt && body.status !== 'cancelled' && body.status !== 'no_show') {
    const ctx = await loadDay(candidate.scheduled_date, prisma);
    const conflict = findConflict(candidate, ctx);
    if (conflict) {
      res.status(409).json({ ...conflict, alternative_start_time: nearestFreeTime(candidate, ctx) });
      return;
    }
  }

  const appt = await prisma.appointment.update({
    where: { id },
    data: {
      ...body,
      scheduled_date: body.scheduled_date ? new Date(body.scheduled_date) : undefined,
    },
  });
  // What changed, for the treatment's History (#136): only the fields sent.
  // A team change carries the lead too, so History can name the whole team (#622).
  const lead = body.co_staff_ids !== undefined && body.staff_id === undefined ? { staff_id: existing.staff_id } : {};
  const before = { ...Object.fromEntries(Object.keys(body).map((k) => [k, (existing as Record<string, unknown>)[k]])), ...lead };
  await prisma.auditLog.create({ data: { admin_id: 'admin', action: 'update', entity_type: 'appointment', entity_id: id, old_value: before as Prisma.InputJsonValue, new_value: { ...body, ...lead } as Prisma.InputJsonValue } });
  res.json(appt);
});

// The treatment card's lists: what this treatment could change to, each option
// already through the booking guard (#136).
app.get('/appointments/:id/choices', async (req: Request, res: Response) => {
  const kind = z.enum(['time', 'staff', 'room', 'therapy']).parse(req.query.kind);
  const now = typeof req.query.now === 'string' && /^\d\d:\d\d$/.test(req.query.now) ? Number(req.query.now.slice(0, 2)) * 60 + Number(req.query.now.slice(3)) : null;
  const seat = typeof req.query.seat === 'string' ? req.query.seat : undefined;
  const why: string[] = [];
  const choices = await cardChoices(req.params.id, kind, now, prisma, seat, why);
  if (!choices) { res.status(404).json({ error: 'Appointment not found' }); return; }
  res.json({ choices, why: why.join(' ') || undefined });
});

// Search across days (#165). A window either side of the day asked about, so
// "Upcoming" and "Past" are the screen's filter, not a second request.
app.get('/appointments/search', async (req: Request, res: Response) => {
  const query = z.object({
    q: z.string().trim().min(1).max(100),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }).parse(req.query);
  const from = new Date(query.from), to = new Date(query.to);
  // The screen sends today ± the same number of days, so the middle is the centre's today.
  const today = new Date((from.getTime() + to.getTime()) / 2);
  today.setUTCHours(0, 0, 0, 0);
  const [hits, patients, out] = await Promise.all([searchTreatments(query.q, from, to, prisma), searchPatients(query.q, today, prisma), searchOut(query.q, today, prisma)]);
  res.json({ hits, patients, out });
});

// The + button's suggestions: who to book next, when, with whom, where (#136).
app.get('/appointments/suggest', async (req: Request, res: Response) => {
  const date = String(req.query.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { res.status(400).json({ error: 'date required' }); return; }
  const now = typeof req.query.now === 'string' && /^\d\d:\d\d$/.test(req.query.now) ? Number(req.query.now.slice(0, 2)) * 60 + Number(req.query.now.slice(3)) : null;
  const pick = z.object({ patient_id: z.string().uuid(), therapy_id: z.string().uuid() }).safeParse(req.query);
  const suggestions = await bookingSuggestions(date, now, prisma, 3, pick.success ? pick.data : undefined);
  res.json({ suggestions, why: pick.success && !suggestions.length ? await whyNoTime(date, pick.data, prisma) : undefined });
});

// The one booking sheet (#285 story 5): who to offer, and the free times, therapists and rooms for the one chosen.
app.get('/appointments/who', async (req: Request, res: Response) => {
  const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), hour: z.string().regex(/^\d\d:00$/).optional() }).parse(req.query);
  res.json(await bookingWho(q.date, prisma, q.hour));
});
// The day's free hours (story s11): how many guests with nothing that day could come in each.
app.get('/appointments/free-hours', async (req: Request, res: Response) => {
  const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.date);
  res.json({ hours: (await freeHours(date, prisma)).map((h) => ({ hour: h.hour, count: h.patients.length })) });
});
app.get('/appointments/options', async (req: Request, res: Response) => {
  const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), patient_id: z.string().uuid(), therapy_id: z.string().uuid(), staff_id: z.string().uuid().optional(), at: z.string().regex(/^\d\d:\d\d$/).optional(), now: z.string().regex(/^\d\d:\d\d$/).optional() }).parse(req.query);
  const out = await bookingOptions(q.date, q.now ? Number(q.now.slice(0, 2)) * 60 + Number(q.now.slice(3)) : null, q, q.at, prisma);
  if (!out) { res.status(404).json({ error: inWords('Patient or therapy not found') }); return; }
  res.json(out);
});

// The therapy list under the + sheet: each with when they last had it, and any already booked that day (#330).
app.get('/appointments/therapies', async (req: Request, res: Response) => {
  const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), patient_id: z.string().uuid() }).parse(req.query);
  res.json({ therapies: await therapyFacts(q.date, q.patient_id, prisma) });
});

// Story 14 (#354): next week, proposed from this week. Book all books every line or none, so the week is never half planned.
app.get('/patients/:id/next-week', async (req: Request, res: Response) => {
  // `days`: 7, or up to 28 for the whole stay (#1428); never past the day before leaving.
  const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), days: z.coerce.number().int().min(1).max(LONGEST_PLAN).default(7),
    // A first plan as ticked, `therapy:sessions` in the sheet's order, to show where Book all would put it (#1441).
    start: z.string().max(600).regex(/^[0-9a-f-]{36}:\d{1,2}(,[0-9a-f-]{36}:\d{1,2}){0,11}$/).optional(), review: z.enum(['true', 'false']).default('true'),
    // A standard plan in place of this week's therapies.
    fresh: z.enum(['true', 'false']).default('false') }).parse(req.query);
  const start = q.start?.split(',').map((x) => x.split(':'));
  const plan = await planNextWeek(String(req.params.id), q.date, prisma, { days: q.days, review: q.review === 'true', fresh: q.fresh === 'true', only: start?.map((x) => x[0]), sessions: start && Object.fromEntries(start.map(([id, n]) => [id, Number(n)])) });
  if (!plan) { res.status(404).json({ error: inWords('Patient not found') }); return; }
  const id = String(req.params.id);
  // Who prescribed it, for the sheet to offer: the doctor they last saw, else the only one there is (#1428).
  const today = centreClock((await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata').date;
  const [doctors, seen, who, diet, chosen] = await Promise.all([
    prisma.staff.findMany({ where: { role: 'doctor', is_active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.appointment.findFirst({ where: { patient_id: id, scheduled_date: { lte: new Date(`${q.date}T00:00:00.000Z`) }, ...HAPPENING, Therapy: { is_consultation: true } }, orderBy: { scheduled_date: 'desc' }, select: { staff_id: true } }),
    prisma.patient.findUnique({ where: { id }, select: { food_limits: true } }),
    planDiet(id, plan.from, today, null, prisma),
    chosenPlan(id, plan.brief, today, prisma),
  ]);
  const prescriber_id = doctors.find((d) => d.id === chosen?.staff_id)?.id ?? doctors.find((d) => d.id === seen?.staff_id)?.id ?? (doctors.length === 1 ? doctors[0].id : null);
  res.json({ ...plan, chosen, doctors, prescriber_id, diet: { from: diet.from, now: diet.now, purification: diet.purification, food_limits: who?.food_limits ?? null } });
});
app.post('/patients/:id/next-week', async (req: Request, res: Response) => {
  const b = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    lines: z.array(z.object({ from_therapy_id: z.string().uuid(), therapy_id: z.string().uuid(), sessions: z.number().int().min(1).max(LONGEST_PLAN).optional() })).max(12),
    review: z.boolean().default(true),
    days: z.number().int().min(1).max(LONGEST_PLAN).default(7),
    // The days the admin was shown as having no free time and said to book without (#1428). Any other gap still refuses everything.
    leave_out: z.array(z.object({ therapy_id: z.string().uuid(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })).max(400).default([]),
    // The diet that starts with it, the doctor who prescribed it, and the starter it came from (#1428).
    diet_template_id: z.string().uuid().nullable().optional(),
    prescriber_id: z.string().uuid().nullable().optional(),
    name: z.string().trim().max(60).optional(),
    // A standard plan in place of this week's therapies, not a repeat of them.
    fresh: z.boolean().default(false),
  }).parse(req.body);
  const id = String(req.params.id);
  const sessions = Object.fromEntries(b.lines.filter((l) => l.sessions).map((l) => [l.from_therapy_id, l.sessions!]));
  const plan = await planNextWeek(id, b.date, prisma, { only: b.lines.map((l) => l.from_therapy_id), swaps: Object.fromEntries(b.lines.map((l) => [l.from_therapy_id, l.therapy_id])), review: b.review, sessions, days: b.days, fresh: b.fresh });
  if (!plan) { res.status(404).json({ error: inWords('Patient not found') }); return; }
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');
  // One line, never a day-by-day list (#1022): the team's reason when that is the cause, else one entry per therapy.
  const known = (therapy_id: string, date: string) => b.leave_out.some((x) => x.therapy_id === therapy_id && x.date === date);
  const gaps = [
    ...plan.lines.flatMap((l) => l.missing.map((m) => ({ ...m, therapy_id: l.therapy_id, name: l.therapy_name }))),
    ...plan.reviews_missing.map((m) => ({ ...m, name: 'Review' })),
  ];
  const short = plan.lines.map((l) => ({ ...l, missing: l.missing.filter((m) => !known(l.therapy_id, m.date)) })).filter((l) => l.missing.length);
  let team: string | undefined;
  for (const l of short) if (!team) team = await whyNoTime(b.date, { patient_id: id, therapy_id: l.therapy_id }, prisma);
  if (team) { res.status(409).json({ message: `Nothing was booked: ${team}`, plan }); return; }
  const missing = short.map((l) => l.missing.length === 1 ? `${l.therapy_name} on ${day(l.missing[0].date)}` : `${l.therapy_name} on ${l.missing.length} days`);
  const unreviewed = plan.reviews_missing.filter((m) => !known(m.therapy_id, m.date));
  if (unreviewed.length) missing.push(unreviewed.length === 1 && unreviewed[0].date === plan.reviews_missing[0].date && plan.review_missing ? 'the next review' : `the review on ${unreviewed.map((m) => day(m.date)).join(' and ')}`);
  if (missing.length) { res.status(409).json({ message: `Nothing was booked: no free time for ${missing.join(', ')}. Untick or swap it and try again.`, plan, missing: gaps, others: plan.lines.reduce((n, l) => n + l.sessions.length, 0) + plan.reviews.length }); return; }
  const rows = [
    ...plan.lines.flatMap((l) => l.sessions.map((s, i) => ({ ...s, therapy_id: l.therapy_id, session_number: i + 1, total_sessions: l.sessions.length }))),
    ...plan.reviews.map((x) => ({ ...x, session_number: 1, total_sessions: 1 })),
  ];
  const ids = rows.map(() => randomUUID());
  const template = b.diet_template_id ? await prisma.dietTemplate.findUnique({ where: { id: b.diet_template_id } }) : null;
  if (b.diet_template_id && !template) { res.status(400).json({ message: 'Nothing was booked: that diet plan no longer exists.' }); return; }
  const today = centreClock((await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata').date;
  const diet = await planDiet(id, plan.from, today, template?.id ?? null, prisma);
  const dieted = !!diet.writes.length;
  const doctor = b.prescriber_id ? await prisma.staff.findFirst({ where: { id: b.prescriber_id, role: 'doctor' } }) : null;
  if (b.prescriber_id && !doctor) { res.status(400).json({ message: 'Nothing was booked: that doctor is no longer here.' }); return; }
  // Prescribed and entered by (#1428): written where the doctor already reads, their plan on the round.
  const was = plan.brief;
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const booked = plan.lines.filter((l) => l.sessions.length).map((l) => `${l.therapy_name} ×${l.sessions.length}`).join(', ');
  const line = doctor && booked ? `Booked plan: ${b.name ? `${b.name.replace(/\s+/g, ' ')}, ` : ''}${day(plan.from)} to ${day(plan.to)}. ${booked}.${dieted ? ` Diet: ${template!.name}.` : ''} Prescribed by ${doctor.name}, entered by ${req.user?.name || req.user?.email || 'the admin'} on ${day(centreClock(settings?.timezone || 'Asia/Kolkata').date)}.` : null;
  const brief = !line ? was : was && BOOKED_PLAN.test(was) ? was.replace(BOOKED_PLAN, () => line) : [was, line].filter(Boolean).join('\n');
  const undo_id = randomUUID();
  // ponytail: planned then written without a lock; a booking made in between is caught by nothing. Add a row lock if two admins ever book at once.
  await prisma.$transaction([
    ...rows.map(({ date, staff_name: _n, ...r }: typeof rows[number] & { staff_name?: string }, i) => prisma.appointment.create({
      data: { id: ids[i], patient_id: id, therapy_id: r.therapy_id, scheduled_date: new Date(`${date}T00:00:00.000Z`), start_time: r.start_time, duration_minutes: r.duration_minutes, staff_id: r.staff_id, co_staff_ids: r.co_staff_ids, room_id: r.room_id, session_number: r.session_number, total_sessions: r.total_sessions, status: 'confirmed', assignment_type: 'auto' },
    })),
    ...diet.writes,
    ...(line ? [prisma.patient.update({ where: { id }, data: { doctor_plan: brief } })] : []),
    // What it takes to put everything back, kept here so Undo is one call however long the plan.
    prisma.auditLog.create({ data: { id: undo_id, admin_id: req.user?.email || 'admin', action: 'stay_plan', entity_type: 'patient', entity_id: id, old_value: JSON.parse(JSON.stringify({ ids, date: plan.from, to: plan.to, diet: dieted ? diet.previous : null, brief: line ? { was, now: brief } : null })), new_value: Prisma.JsonNull } }),
  ]);
  res.status(201).json({ ids, count: ids.length, undo_id, diet: dieted ? template!.name : null, diet_kept: !!template && diet.purification });
});
/** Undo a booked plan: its treatments, its diet and its line in the doctor's plan, all of it (#1428). */
app.post('/patients/:id/next-week/undo', async (req: Request, res: Response) => {
  const { undo_id } = z.object({ undo_id: z.string().uuid() }).parse(req.body);
  const id = String(req.params.id);
  const row = await prisma.auditLog.findUnique({ where: { id: undo_id } });
  if (!row || row.action !== 'stay_plan' || row.entity_id !== id) { res.status(404).json({ error: 'Nothing to undo' }); return; }
  const kept = row.old_value as unknown as { ids: string[]; date: string; diet: Parameters<typeof restoreDiet>[2] | null; brief: { was: string | null; now: string } | null };
  const patient = await prisma.patient.findUnique({ where: { id }, select: { doctor_plan: true } });
  if (kept.diet) await restoreDiet(id, kept.date, kept.diet, prisma);
  await prisma.$transaction([
    // A treatment already given stays on the record.
    prisma.appointment.deleteMany({ where: { id: { in: kept.ids }, patient_id: id, status: 'confirmed' } }),
    // The doctor may have written since: then their words stay.
    ...(kept.brief && patient?.doctor_plan === kept.brief.now ? [prisma.patient.update({ where: { id }, data: { doctor_plan: kept.brief.was } })] : []),
    prisma.auditLog.update({ where: { id: undo_id }, data: { action: 'stay_plan_undone' } }),
  ]);
  res.json({ ok: true });
});

app.get('/starter-courses', async (_req: Request, res: Response) => { res.json(await starterCourses(prisma)); });

/** The starter courses offered for a new guest (#984), replaced whole. */
app.put('/starter-courses', requireAdmin, async (req: Request, res: Response) => {
  const courses = z.array(z.object({ name: z.string().trim().min(1).max(60), days: z.union([z.literal(7), z.literal(14), z.literal(21), z.literal(28)]).default(7), diet_template_id: z.string().uuid().nullable().default(null), lines: z.array(z.object({ therapy_id: z.string().uuid(), sessions: z.number().int().min(1).max(LONGEST_PLAN) })).min(1).max(12) })).max(40).parse(req.body);
  await prisma.settings.update({ where: { id: 'singleton' }, data: { starter_courses: courses } });
  res.json(courses);
});

// The consultation a new patient is pre-booked into (#285 story 4): the next free doctor and room.
app.get('/consultations/next', async (req: Request, res: Response) => {
  const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), now: z.string().regex(/^\d\d:\d\d$/).optional() }).parse(req.query);
  // No doctor sees guests: there is nothing to offer and nothing to say is missing.
  if ((await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { doctor_sees_guests: true } }))?.doctor_sees_guests === false) { res.json({ slots: [], off: true }); return; }
  const slots = await nextConsultations(q.date, q.now ? Number(q.now.slice(0, 2)) * 60 + Number(q.now.slice(3)) : null, prisma);
  res.json({ slots, why: slots.length ? undefined : await whyNoConsultation(prisma) });
});

// Book one treatment at an exact time, therapist and room: what the + sheet
// offered. Put through the same guard as every edit, so it saves only if it fits.
app.post('/appointments/one', async (req: Request, res: Response) => {
  const b = z.object({
    patient_id: z.string().uuid(), therapy_id: z.string().uuid(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    start_time: z.string().regex(/^\d\d:\d\d$/), staff_id: z.string().uuid(), co_staff_ids: z.array(z.string().uuid()).default([]), room_id: z.string().uuid(),
    // "Book anyway": the daily limit and a repeated therapy are asked about, never refused.
    confirm: z.boolean().default(false),
  }).parse(req.body);
  const therapy = await prisma.therapy.findUnique({ where: { id: b.therapy_id } });
  if (!therapy) { res.status(404).json({ error: 'Therapy not found' }); return; }
  const scheduled_date = new Date(`${b.date}T00:00:00.000Z`);
  const stay = await prisma.patientStay.findFirst({ where: { patient_id: b.patient_id, start_date: { lte: scheduled_date }, end_date: { gte: scheduled_date } } });
  if (!stay) { res.status(409).json({ reason: 'NOT_STAYING', ...(await notStaying(b.patient_id, scheduled_date, prisma)), message: inWords('This patient is not staying on that day.') }); return; }
  const candidate = { scheduled_date, start_time: b.start_time, duration_minutes: therapy.duration_minutes, staff_id: b.staff_id, co_staff_ids: b.co_staff_ids, room_id: b.room_id, patient_id: b.patient_id, therapy_id: b.therapy_id };
  const ctx = await loadDay(scheduled_date, prisma);
  const conflict = findConflict(candidate, ctx);
  if (conflict) {
    // Every refusal carries a way forward: the nearest time that works, else another therapy.
    const alt = nearestFreeTime(candidate, ctx);
    const actions: Action[] = [alt ? { kind: 'book_at', label: `Book at ${alt}`, date: b.date, start_time: alt } : { kind: 'other_therapy', label: 'Try another therapy' }];
    res.status(409).json({ ...conflict, actions });
    return;
  }
  const once = await oncePerCourse(candidate, prisma);
  const soft = [...softWarnings(candidate, ctx), ...(once ? [once] : [])];
  if (soft.length && !b.confirm) {
    res.status(409).json({ soft: true, reason: soft[0].reason, message: soft.map((w) => w.message).join(' '), warnings: soft, actions: [{ kind: 'book_anyway', label: 'Book anyway' }] });
    return;
  }
  const appt = await prisma.appointment.create({ data: { ...candidate, session_number: 1, total_sessions: 1, status: 'confirmed', assignment_type: 'manual' } });
  // The booked panel says how full their day is now.
  const note = await beforeConsultation(candidate, prisma);
  res.status(201).json({ ...appt, day_count: ctx.appointments.filter((a) => a.patient_id === b.patient_id).length + 1, ...(note ? { note: note.message } : {}) });
});

app.get('/appointments/:id/history', async (req: Request, res: Response) => {
  const entries = await historyOf(req.params.id, prisma);
  if (!entries) { res.status(404).json({ error: 'Appointment not found' }); return; }
  res.json({ entries });
});

app.delete('/appointments/:id', async (req: Request, res: Response) => {
  const id = req.params.id;
  const prev = await prisma.appointment.findUnique({ where: { id } });
  await prisma.appointment.delete({ where: { id } });
  try {
    await prisma.auditLog.create({ data: { admin_id: 'admin', action: 'delete', entity_type: 'appointment', entity_id: id, old_value: prev as any, new_value: Prisma.JsonNull } });
  } catch {}
  res.status(204).end();
});
// Stored dates are calendar days at UTC midnight, so they are read in UTC; a zone west of UTC would give the day before (#723).
const ymdInTZ = (date: Date) => {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts = fmt.formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value || String(date.getFullYear());
  const m = parts.find((p) => p.type === 'month')?.value || String(date.getMonth() + 1).padStart(2, '0');
  const d = parts.find((p) => p.type === 'day')?.value || String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};
