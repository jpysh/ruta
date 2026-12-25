/**
 * Private links (#219): a therapist, doctor or resident opens their own day
 * from a URL with no sign-in. The token is the only key, so it is long and
 * random, and reissuing it is how the admin revokes one. What a link can do is
 * narrow on purpose: record on its own treatments, raise an issue, never an
 * admin action.
 */
import { randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { PrismaClient, type Prisma } from '@prisma/client';
import { activeEventsOnDay, centreClock, eventAppliesToStaff, hoursOn, offOnDay, overlaps, teamOf, toMinutes } from './availability.js';
import { loadDay, staffDay, type TreatmentLimits } from './appointmentGuard.js';
import { loadProgramme } from './programme.js';
import { loadDietsForDay, mealLabel, mealOrder } from './dietResolution.js';
import { lastReadings } from './residentDay.js';
import { checkDay, dayName } from './dayCheck.js';
import { dischargeOf, saveDischarge } from './discharge.js';
import { owesDischarge, reviewGap } from './attention.js';
import { planDiet } from './patientDiet.js';
import { BOOKED_PLAN, starterCourses } from './starters.js';
import { checkBody, morningList, saveCheck, tellOf } from './morningCheck.js';
import { checkReading, isNews, notDoneYet, READING } from './readings.js';
import { renderDischarge } from './pdf/dischargePdf.js';
import { inWords } from './words.js';

const prisma = new PrismaClient();
const DAY_MS = 86400000;
export const newLinkToken = () => randomBytes(18).toString('base64url');

type Person = { kind: 'therapist' | 'doctor'; id: string; name: string } | { kind: 'patient'; id: string; name: string };
type Record = { checklist?: { [item: string]: boolean }; vitals?: { [field: string]: string }; room_ready?: boolean; /** The centre's clock when the therapist ticked Done (#522). */ done?: string; feedback?: 'up' | 'down'; feedback_note?: string; feedback_seen?: boolean };
type ChecklistItem = { text: string; required: boolean };

async function personOf(token: string): Promise<Person | null> {
  if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  const s = await prisma.staff.findUnique({ where: { link_token: token } });
  if (s?.is_active) return { kind: s.role === 'doctor' ? 'doctor' : 'therapist', id: s.id, name: s.name };
  const p = await prisma.patient.findUnique({ where: { link_token: token } });
  return p && !(await linkLapsed(p.id, prisma)) ? { kind: 'patient', id: p.id, name: p.name } : null;
}

/**
 * A guest's link stops 30 days after their last stay ends (#827): forwarded on
 * WhatsApp it would otherwise show health details for ever. A guest with no
 * stay yet keeps theirs, since they fill their details before arriving.
 */
export async function linkLapsed(patientId: string, db: PrismaClient): Promise<boolean> {
  const last = await db.patientStay.findFirst({ where: { patient_id: patientId }, orderBy: { end_date: 'desc' }, select: { end_date: true } });
  if (!last) return false;
  const settings = await db.settings.findUnique({ where: { id: 'singleton' } });
  const today = Date.parse(`${centreClock(settings?.timezone || 'Asia/Kolkata').date}T00:00:00.000Z`);
  return last.end_date.getTime() + 30 * 86400000 < today;
}

const HAPPENING: Prisma.AppointmentWhereInput = { status: { notIn: ['cancelled'] } };
const mine = (who: Person): Prisma.AppointmentWhereInput =>
  who.kind === 'patient' ? { patient_id: who.id } : { OR: [{ staff_id: who.id }, { co_staff_ids: { has: who.id } }] };

/**
 * After a fix (#1427): each therapist whose day it changed, with their private
 * link, and every patient still without cover on those days, with the reason.
 * `batches` are the fixes just accepted; one undone since says nothing. Someone
 * off that whole day is left out: the fix is about the people who are in.
 */
export async function whoToTell(batches: string[], dates: string[], prisma: PrismaClient) {
  type Side = { staff_id?: string | null; co_staff_ids?: string[]; room_id?: string | null; start_time?: string; scheduled_date?: string; status?: string };
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const today = centreClock(settings?.timezone || 'Asia/Kolkata').date;
  const rows = await prisma.auditLog.findMany({ where: { id: { in: batches }, action: { in: ['replan', 'dayfix'] } } });
  const changed = new Map<string, Set<string>>(); // date, then who
  const days = new Set(dates);
  for (const row of rows) {
    const old = row.old_value as { date?: string | null; writes?: { appointment_id: string; before: Side; after: Side }[] } | null;
    const writes = old?.writes ?? [];
    const now = new Map((await prisma.appointment.findMany({ where: { id: { in: writes.map((w) => w.appointment_id) } }, select: { id: true, status: true } })).map((a) => [a.id, a.status]));
    for (const w of writes) {
      const on = (x: Side) => x.scheduled_date?.slice(0, 10) ?? old?.date ?? '';
      const team = (x: Side) => [x.staff_id, ...(x.co_staff_ids ?? [])].filter((id): id is string => !!id);
      const cancelled = w.after.status === 'cancelled' || now.get(w.appointment_id) === 'cancelled';
      const same = (x: Side) => JSON.stringify([on(x), x.start_time, x.room_id ?? null, team(x)]);
      if (!cancelled && same(w.before) === same(w.after)) continue;
      days.add(on(w.before));
      for (const side of cancelled ? [w.before] : [w.before, w.after]) for (const id of team(side)) changed.set(on(side), (changed.get(on(side)) ?? new Set()).add(id));
    }
  }
  const told = new Map<string, string[]>();
  for (const [date, ids] of [...changed].sort(([a], [b]) => a.localeCompare(b))) {
    if (date < today) continue;
    const off = new Set(staffDay(await loadDay(new Date(`${date}T00:00:00.000Z`), prisma)).filter((d) => d.off).map((d) => d.staff_id));
    for (const id of ids) if (!off.has(id)) told.set(id, [...(told.get(id) ?? []), date]);
  }
  const people = [];
  for (const s of await prisma.staff.findMany({ where: { id: { in: [...told.keys()] }, is_active: true }, orderBy: { name: 'asc' } })) {
    const token = s.link_token ?? (await prisma.staff.update({ where: { id: s.id }, data: { link_token: newLinkToken() } })).link_token!;
    people.push({ id: s.id, name: s.name, phone: s.phone, token, dates: told.get(s.id)! });
  }
  const uncovered = [];
  for (const date of [...days].filter((d) => d >= today).sort()) {
    const check = await checkDay(new Date(`${date}T00:00:00.000Z`), prisma);
    for (const p of check.problems) {
      if (!['STAFF_OFF', 'NO_THERAPIST', 'STAFF_SHORT'].includes(p.kind) || p.problem_class !== 'blocking') continue;
      uncovered.push({ date, start_time: p.start_time, who: p.who, why: p.fix ? `${p.fix.date === date ? `${p.what} It could go` : 'Nobody else can take it that day. It could go'} to ${p.fix.label}.` : p.no_fix_reason || p.what });
    }
  }
  return { people, uncovered };
}

/** Kinds a person must see now (an SOS, a guest unwell, an unusual reading a therapist confirmed): on the admin's day itself, not only counted. */
const ALERTS = ['sos', 'unwell', 'reading'];

/**
 * An SOS or a guest unwell that nobody has marked seen: who, which guest, which room and since when.
 * An SOS sent without a treatment takes the one that person is giving at that minute, marked `likely`,
 * because where to run is what the admin needs and the sender had no time to say.
 */
export async function openAlerts(prisma: PrismaClient) {
  // ponytail: a week back, so rows from before this existed do not all appear at once; an alert unseen for a week is no longer one.
  const issues = await prisma.linkIssue.findMany({ where: { kind: { in: ALERTS }, created_at: { gte: new Date(Date.now() - 7 * DAY_MS) } }, orderBy: { created_at: 'desc' } });
  if (issues.every((i) => i.seen)) return [];
  const zone = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  const today = centreClock(zone).date;
  const staff = new Map((await prisma.staff.findMany({ where: { id: { in: issues.map((i) => i.staff_id) } }, select: { id: true, name: true, phone: true, role: true } })).map((s) => [s.id, s]));
  const include = { Room: { select: { name: true } }, Patient: { select: { name: true } }, Therapy: { select: { name: true } } } as const;
  // From the morning check, or a doctor on their round: the guest is named by themself, in the room they sleep in.
  const checked = new Map((await prisma.patient.findMany({ where: { id: { in: issues.flatMap((i) => i.patient_id ?? []) } }, select: { id: true, name: true, Stays: { where: { start_date: { lte: new Date(`${today}T00:00:00.000Z`) } }, orderBy: { start_date: 'desc' }, take: 1, select: { GuestRoom: { select: { name: true } } } } } })).map((p) => [p.id, p]));
  const alerts = await Promise.all(issues.map(async (i) => {
    const slept = i.patient_id ? checked.get(i.patient_id) : undefined;
    const at = centreClock(zone, i.created_at);
    const named = i.appointment_id ? await prisma.appointment.findUnique({ where: { id: i.appointment_id }, include }) : null;
    const now = toMinutes(at.time);
    const likely = i.appointment_id || i.patient_id ? null : (await prisma.appointment.findMany({ where: { OR: [{ staff_id: i.staff_id }, { co_staff_ids: { has: i.staff_id } }], ...HAPPENING, scheduled_date: new Date(`${at.date}T00:00:00.000Z`) }, include }))
      .find((x) => toMinutes(x.start_time) <= now && now < toMinutes(x.start_time) + x.duration_minutes) ?? null;
    const a = named ?? likely;
    return {
      seen: i.seen, patient_id: i.patient_id ?? named?.patient_id ?? null,
      id: i.id, kind: i.kind, note: i.note, by: staff.get(i.staff_id)?.name ?? inWords('A therapist'), phone: staff.get(i.staff_id)?.phone ?? null,
      guest: slept?.name ?? a?.Patient.name ?? null, room: slept ? slept.Stays[0]?.GuestRoom?.name ?? null : a?.Room?.name ?? null, treatment: i.patient_id ? (staff.get(i.staff_id)?.role === 'doctor' ? null : 'Morning check') : a ? `${a.start_time} ${a.Therapy.name}` : null, likely: !!likely,
      at: at.time, on: at.date === today ? null : dayName(at.date),
    };
  }));
  // One "unwell" card a guest, whoever said it: the newest, with the earlier words nobody has marked seen. Marking it seen settles them all.
  const same = (a: (typeof alerts)[number]) => alerts.filter((x) => a.kind === 'unwell' && x.kind === 'unwell' && !!a.patient_id && x.patient_id === a.patient_id);
  return alerts.filter((a) => !a.seen && (same(a)[0] ?? a) === a).map(({ seen: _, patient_id: _p, ...a }) => {
    const earlier = alerts.filter((x) => !x.seen && x.id !== a.id && same(x)[0]?.id === a.id).map((x) => `${x.by} at ${x.at}${x.note ? `: ${x.note}` : ''}`);
    return earlier.length ? { ...a, note: [a.note, `Also said by ${earlier.join('; ')}`].filter(Boolean).join(' · ') } : a;
  }).sort((a, b) => Number(b.kind === 'sos') - Number(a.kind === 'sos'));
}

type Told = { kind: string; by: string; staff_id: string; at: string; yesterday: boolean; note: string | null; time: Date };
/**
 * Guests said to be unwell, or with an unusual reading confirmed, today or yesterday (yesterday's evening is this
 * morning's round): the newest "unwell" first, then every reading, so neither hides the other.
 */
async function unwellNow(zone: string, prisma: PrismaClient) {
  const today = centreClock(zone).date;
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
  const issues = (await prisma.linkIssue.findMany({ where: { kind: { in: ['unwell', 'reading'] }, OR: [{ appointment_id: { not: null } }, { patient_id: { not: null } }], created_at: { gte: new Date(Date.now() - 3 * DAY_MS) } }, orderBy: { created_at: 'desc' } }))
    .filter((i) => centreClock(zone, i.created_at).date >= from);
  const [appts, staff] = await Promise.all([
    prisma.appointment.findMany({ where: { id: { in: issues.flatMap((i) => i.appointment_id ?? []) } }, select: { id: true, patient_id: true } }),
    prisma.staff.findMany({ where: { id: { in: issues.map((i) => i.staff_id) } }, select: { id: true, name: true } }),
  ]);
  const told = new Map<string, Told[]>();
  for (const i of [...issues.filter((x) => x.kind === 'unwell'), ...issues.filter((x) => x.kind === 'reading')]) {
    const patient = i.patient_id ?? appts.find((a) => a.id === i.appointment_id)?.patient_id;
    const clock = centreClock(zone, i.created_at);
    const list = patient ? told.get(patient) ?? [] : [];
    if (!patient || (i.kind === 'unwell' && list.length)) continue;
    told.set(patient, [...list, { kind: i.kind, by: staff.find((s) => s.id === i.staff_id)?.name ?? inWords('a therapist'), staff_id: i.staff_id, at: clock.time, yesterday: clock.date !== today, note: i.note, time: i.created_at }]);
  }
  return told;
}

/** Whose link opens the morning check, where the centre has one: a doctor's, and that of anyone marked in Staff as doing it. */
const checksMornings = async (who: Person, on: boolean | undefined) =>
  !!on && who.kind !== 'patient' && (who.kind === 'doctor' || !!(await prisma.staff.findUnique({ where: { id: who.id }, select: { morning_check: true } }))?.morning_check);

export const linkRouter = Router();

// A mistyped or revoked link reads the same as one that never existed.
const gone = (res: Response) => res.status(404).json({ error: 'This link is no longer valid. Ask the centre for a new one.' });

linkRouter.get('/:token', async (req: Request, res: Response) => {
  const who = await personOf(String(req.params.token));
  if (!who) return gone(res);
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const clock = centreClock(settings?.timezone || 'Asia/Kolkata');
  const today = clock.date;
  // A guest not here yet opens on their first day, and is told when it is, not shown an empty today (#498).
  const next = who.kind === 'patient' ? await prisma.patientStay.findFirst({ where: { patient_id: who.id, end_date: { gte: new Date(`${today}T00:00:00.000Z`) } }, orderBy: { start_date: 'asc' } }) : null;
  const arrives = next && next.start_date.toISOString().slice(0, 10) > today ? next.start_date.toISOString().slice(0, 10) : null;
  // A stay of one day is a visit: there is no leaving date to tell.
  const leaves = arrives && next!.end_date > next!.start_date ? next!.end_date.toISOString().slice(0, 10) : null;
  // After closing, today is finished: the link opens on tomorrow as the admin's Day does (#662), unless a guest leaves today.
  const tomorrow = new Date(Date.parse(`${today}T00:00:00.000Z`) + 86400000).toISOString().slice(0, 10);
  const closed = clock.time >= (settings?.closing_time || '18:00') && !(who.kind === 'patient' && (!next || next.end_date.toISOString().slice(0, 10) <= today));
  // A doctor with someone unwell to see, or a round half done, is still on today, whatever the hour.
  const stay_today = closed && !req.query.date && who.kind === 'doctor' && await roundOpen(who.id);
  const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).catch(arrives ?? (closed && !stay_today ? tomorrow : today)).parse(req.query.date);
  const appts = await prisma.appointment.findMany({
    where: { ...mine(who), ...HAPPENING, scheduled_date: new Date(`${date}T00:00:00.000Z`) },
    orderBy: { start_time: 'asc' },
    include: { Therapy: true, Room: { select: { name: true } }, Patient: { select: { name: true } } },
  });
  const staffIds = [...new Set(appts.flatMap((a) => teamOf(a)))];
  const names = new Map((await prisma.staff.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
  const day = new Date(`${date}T00:00:00.000Z`);
  // A partner who is off is marked, as the printed rota does: the one reading this would otherwise wait for them.
  const offNow = async () => {
    const [people, rows] = await Promise.all([prisma.staff.findMany({ where: { id: { in: staffIds } }, select: { id: true, weekly_schedule: true } }), prisma.timeOff.findMany({ where: { entity_type: 'staff', entity_id: { in: staffIds } } })]);
    return (id: string, s: number, e: number) => hoursOn(people.find((x) => x.id === id)?.weekly_schedule, day) === null || offOnDay(rows, 'staff', id, day).some((b) => overlaps(b.s, b.e, s, e));
  };
  const partnerOff = await offNow();
  // A free day says why (#424): a therapist's day off, and a patient's meals even with no treatment.
  const ctx = who.kind === 'patient' ? null : await loadDay(day, prisma);
  const off = ctx ? staffDay(ctx).find((d) => d.staff_id === who.id)?.off || null : null;
  // Part of the day away says so, as the printed sheet does, so the link never reads as a full day (#745).
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  // Only the part inside their shift (#749): a leave that ends before they start is nothing to them.
  const shift = ctx ? hoursOn(ctx.staff.find((x) => x.id === who.id)?.weekly_schedule, day) || { s: toMinutes(settings?.opening_time || '09:00'), e: toMinutes(settings?.closing_time || '18:00') } : null;
  // Away all day with treatments still on their name: say so above them, not only on an empty day (#760).
  const away = off && appts.length ? [`Not in all day · ${off}`] : ctx && shift && !off ? offOnDay(ctx.timeOff, 'staff', who.id, day).filter((b) => !b.whole)
    .map((b) => ({ ...b, s: Math.max(b.s, shift.s), e: Math.min(b.e, shift.e) })).filter((b) => b.s < b.e)
    .map((b) => `Not in ${hm(b.s)}–${hm(b.e)} · ${b.label}`) : [];
  let meals: { meal: string; text: string }[] = [];
  // What the centre wrote for this guest around a treatment: on their page on a treatment day, as on the diet sheet.
  let advice: { before: string | null; after: string | null } | null = null;
  let stayToday: { group_name: string | null } | null = null;
  if (who.kind === 'patient') {
    const patient = await prisma.patient.findUnique({ where: { id: who.id }, include: { Stays: { where: { start_date: { lte: day }, end_date: { gte: day } } } } });
    const [before, after] = [patient?.before_treatment?.trim() || settings?.before_treatment || null, patient?.after_treatment?.trim() || null];
    if (appts.length && (before || after)) advice = { before, after };
    if (patient?.Stays.length) {
      stayToday = patient.Stays[0];
      const diet = (await loadDietsForDay(day, prisma)).dietFor(patient, appts.length > 0);
      meals = mealOrder.filter((m) => diet.meals[m]).map((m) => ({ meal: mealLabel[m], text: diet.meals[m]! }));
      // No plan yet: the kitchen feeds them the usual food, so the link says so rather than nothing (#764).
      if (!meals.length) meals = [{ meal: 'All meals', text: "The centre's usual food" }];
    }
  }
  // The centre's round as it touches them (#1452): what a therapist runs, what a guest in house may go to. The printed sheet's rules.
  const roomNames = new Map((await prisma.therapyRoom.findMany({ select: { id: true, name: true } })).map((r) => [r.id, r.name]));
  const round = await loadProgramme(prisma, day, day);
  const theirs = activeEventsOnDay(round.events, day).filter((e) => {
    if (who.kind !== 'patient') return !off && eventAppliesToStaff(e, who.id);
    const row = e as typeof e & { patients_scope: string | null; patient_ids: string[]; group_name: string | null };
    if (row.patients_scope === 'custom') return row.patient_ids.includes(who.id);
    if (row.patients_scope === 'group') return !!stayToday?.group_name && row.group_name === stayToday.group_name;
    return !!stayToday && row.patients_scope !== 'none';
  });
  // A guest's class by day of stay stands in for a daily one it overlaps; a meal stays a meal.
  const isMeal = (e: { activity_name: string }) => mealOrder.some((m) => mealLabel[m].toLowerCase() === e.activity_name.trim().toLowerCase());
  const at = (e: { start_time: string; end_time: string }) => [toMinutes(e.start_time), toMinutes(e.end_time)] as const;
  const stay_day = who.kind === 'patient' ? round.dayOf(who.id, day) : null;
  const classes = theirs.filter((e) => who.kind !== 'patient' || e.from_day || isMeal(e) || !theirs.some((o) => o.from_day && overlaps(...at(e), ...at(o))))
    .sort((a, b) => a.start_time.localeCompare(b.start_time))
    .map((e) => ({ ...(e.from_day && who.kind !== 'patient' ? { guests: (e as typeof e & { patient_ids: string[] }).patient_ids.length } : {}), name: e.activity_name, start_time: e.start_time, end_time: e.end_time, room: e.room_id ? roomNames.get(e.room_id) ?? null : null }));
  // On the leaving day, and for a week after, the guest is asked how the stay was, once (#509).
  const ended = who.kind === 'patient' ? await prisma.patientStay.findFirst({ where: { patient_id: who.id, start_date: { lte: new Date(`${today}T00:00:00.000Z`) }, end_date: { lte: new Date(`${today}T00:00:00.000Z`), gte: new Date(Date.parse(`${today}T00:00:00.000Z`) - 7 * 86400000) } }, orderBy: { end_date: 'desc' } }) : null;
  // A patient fills their own details before arriving (#489): what the card's More details holds.
  // Asked while they are here or coming, never on the leaving day or after (#549).
  const stillHere = who.kind === 'patient' ? await prisma.patientStay.findFirst({ where: { patient_id: who.id, end_date: { gt: new Date(`${today}T00:00:00.000Z`) } }, select: { id: true } }) : null;
  const anyStay = who.kind === 'patient' && !stillHere ? await prisma.patientStay.findFirst({ where: { patient_id: who.id }, select: { id: true } }) : null;
  const details = who.kind === 'patient' && (stillHere || !anyStay) ? await prisma.patient.findUnique({ where: { id: who.id }, select: DETAILS }) : null;
  // What this person told the centre on the day shown (or today, when closing has turned the page to tomorrow),
  // and whether anyone has seen it: said on the page, not only in a message that fades.
  const said = who.kind === 'patient' ? [] : (await prisma.linkIssue.findMany({ where: { staff_id: who.id, patient_id: null, created_at: { gte: new Date(day.getTime() - DAY_MS), lt: new Date(day.getTime() + 2 * DAY_MS) } }, orderBy: { created_at: 'desc' } }))
    .map((i) => ({ kind: i.kind, note: i.kind === 'reading' ? i.note : null, appointment_id: i.appointment_id, seen: i.seen, clock: centreClock(settings?.timezone || 'Asia/Kolkata', i.created_at) }))
    .filter((i) => i.clock.date === date || (closed && date === tomorrow && i.clock.date === today)).map(({ clock: c, ...i }) => ({ ...i, at: c.time }));
  // What another therapist said about a guest reaches whoever treats them later that day (the round's own list). Only
  // today, only on this person's own treatments, and not their own words, which `said` already shows.
  const heard = who.kind === 'therapist' && date === today ? await unwellNow(settings?.timezone || 'Asia/Kolkata', prisma) : null;
  const told = (patient: string) => (heard?.get(patient) ?? []).filter((u) => !u.yesterday && u.staff_id !== who.id).map(({ time: _, staff_id: _s, ...u }) => u);
  // The first number on the letterhead is the one to ring when it cannot wait; guests are given it too.
  // It is free text: "05966 123456 / 98…" is two numbers, and words with no number in them are none.
  const first = (settings?.letterhead as { phones?: string } | null)?.phones?.split(/[,;/|]| or /)[0].trim();
  const phone = first && first.replace(/\D/g, '').length >= 5 ? first : null;
  // A guest in house is told when they go: the current stay only, by the centre's day. A one-day visit has nothing to tell.
  const leaving = next && !arrives && next.end_date > next.start_date ? next.end_date.toISOString().slice(0, 10) : null;
  res.json({
    who: { kind: who.kind, name: who.name },
    phone,
    leaving,
    morning_check: await checksMornings(who, settings?.morning_check),
    ...(who.kind === 'patient' ? {} : { said }),
    ...(details ? { details: { ...details, date_of_birth: details.date_of_birth?.toISOString().slice(0, 10) ?? null } } : {}),
    centre: settings?.centre_name || 'Wellness Centre',
    // The centre's clock, so 'over' is decided where the treatment is, not by the phone's timezone (#529).
    date, today, now: clock.time, arrives, leaves, advice, off, away, meals, classes, stay_day, own_treatments: settings?.own_treatments !== false,
    feedback: ended ? { given: (ended.feedback as { rating: string; note: string } | null) ?? null, visit: !ended.on_site } : null,
    items: appts.map((a) => {
      const record = (a.record || {}) as Record;
      const base = {
        id: a.id, start_time: a.start_time, duration_minutes: a.duration_minutes, status: a.status,
        therapy: a.Therapy.name, description: a.Therapy.description, room: a.Room?.name ?? null,
      };
      // A resident sees their own schedule and their thumbs; nothing the staff record.
      if (who.kind === 'patient') return { ...base, with: teamOf(a).map((id) => names.get(id) || ''), feedback: record.feedback ?? null, feedback_note: record.feedback_note ?? null };
      return {
        ...base,
        patient: a.Patient.name,
        told: told(a.patient_id),
        with: teamOf(a).filter((id) => id !== who.id).map((id) => `${names.get(id) || ''}${partnerOff(id, toMinutes(a.start_time), toMinutes(a.start_time) + a.duration_minutes) ? ' (OFF: needs someone)' : ''}`),
        products: a.Therapy.products, amenities: a.Therapy.required_amenities.map((x) => x.replace(/_/g, " ")),
        checklist: ((a.Therapy.checklist || []) as ChecklistItem[]).map((c) => ({ ...c, done: !!record.checklist?.[c.text] })),
        vitals: a.Therapy.vitals.map((f) => ({ field: f, value: record.vitals?.[f] ?? '' })),
        room_ready: !!record.room_ready,
        done: record.done ?? null,
        ...(who.kind === 'doctor' ? { note: a.notes } : {}),
      };
    }),
  });
});

const text = z.string().trim().max(1000);
linkRouter.post('/:token/appointments/:id', async (req: Request, res: Response) => {
  const who = await personOf(String(req.params.token));
  if (!who) return gone(res);
  const a = await prisma.appointment.findFirst({ where: { id: String(req.params.id), ...mine(who) }, include: { Therapy: true } });
  if (!a) { res.status(404).json({ error: 'Not one of your treatments.' }); return; }
  const record = { ...((a.record || {}) as Record) };
  let notes: string | null | undefined;
  // Readings changed here, each with what to tell the admin and the doctor when it is unusual.
  let readings: { name: string; tell: string | null }[] = [];
  if (who.kind === 'patient') {
    const body = z.object({ feedback: z.enum(['up', 'down']).nullable().optional(), feedback_note: text.optional() }).strict().parse(req.body);
    if (body.feedback !== undefined) { record.feedback = body.feedback ?? undefined; record.feedback_seen = false; }
    if (body.feedback_note !== undefined) record.feedback_note = body.feedback_note || undefined;
  } else {
    const items = ((a.Therapy.checklist || []) as ChecklistItem[]).map((c) => c.text);
    const body = z.object({
      checklist: z.record(z.string(), z.boolean()).optional(),
      vitals: z.record(z.string(), z.string().trim().max(40)).optional(),
      room_ready: z.boolean().optional(),
      done: z.boolean().optional(),
      /** The therapist was asked about an unusual reading and said it is right. */
      sure: z.boolean().optional(),
      note: text.optional(),
    }).strict().parse(req.body);
    // Only what this therapy asks for: the link is not a free-form store.
    if (body.checklist) record.checklist = { ...record.checklist, ...Object.fromEntries(Object.entries(body.checklist).filter(([k]) => items.includes(k))) };
    const vitals = Object.entries(body.vitals ?? {}).filter(([k]) => a.Therapy.vitals.includes(k)).map(([k, v]) => [k, checkReading(k, v)] as const);
    // The phone asks first; a phone still on an older page is stopped here with the same words.
    const wrong = vitals.map(([, c]) => c.error ?? (body.sure ? undefined : c.ask)).find(Boolean);
    if (wrong) { res.status(400).json({ error: wrong }); return; }
    const zone = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
    // A doctor's own reading needs no telling.
    const news = who.kind === 'therapist' && isNews(a.scheduled_date, centreClock(zone).date);
    readings = vitals.filter(([k, c]) => c.value !== (record.vitals?.[k] ?? '')).map(([k, c]) => ({ name: READING[k] ?? k, tell: news && c.ask ? `${READING[k] ?? k} ${c.value}` : null }));
    if (vitals.length) record.vitals = { ...record.vitals, ...Object.fromEntries(vitals.map(([k, c]) => [k, c.value])) };
    if (body.room_ready !== undefined) record.room_ready = body.room_ready;
    if (body.done !== undefined) {
      if (body.done) {
        const on = a.scheduled_date.toISOString().slice(0, 10);
        const why = on > centreClock(zone).date ? `This treatment is on ${dayName(on)}. Done can be ticked that day.`
          : notDoneYet(((a.Therapy.checklist || []) as ChecklistItem[]).map((c) => ({ ...c, done: !!record.checklist?.[c.text] })));
        if (why) { res.status(409).json({ error: why }); return; }
      }
      record.done = body.done ? record.done ?? centreClock(zone).time : undefined;
    }
    if (body.note !== undefined) {
      if (who.kind !== 'doctor') { res.status(403).json({ error: 'Only the doctor writes the consultation note.' }); return; }
      notes = body.note || null;
    }
  }
  const updated = await prisma.appointment.update({ where: { id: a.id }, data: { record: record as Prisma.InputJsonValue, ...(notes !== undefined ? { notes } : {}) } });
  for (const r of readings) {
    // A reading corrected is no longer what the first one said.
    await prisma.linkIssue.deleteMany({ where: { appointment_id: a.id, kind: 'reading', note: { startsWith: `${r.name} ` } } });
    if (r.tell) await prisma.linkIssue.create({ data: { staff_id: who.id, kind: 'reading', note: r.tell, appointment_id: a.id } });
  }
  res.json({ id: updated.id, record: updated.record, note: updated.notes });
});

const DETAILS = { phone: true, email: true, date_of_birth: true, address: true, country: true, id_number: true, emergency_contact: true, emergency_phone: true, visa_number: true, visa_valid_until: true } as const;
const field = z.string().trim().max(200);
linkRouter.put('/:token/details', async (req: Request, res: Response) => {
  const who = await personOf(String(req.params.token));
  if (!who) return gone(res);
  if (who.kind !== 'patient') { res.status(403).json({ error: inWords('Only a patient fills their own details.') }); return; }
  const b = z.object({
    phone: field, email: field, address: z.string().trim().max(500), country: field, id_number: field, emergency_contact: field, emergency_phone: field, visa_number: field,
    date_of_birth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')),
    // A foreign guest's visa, for Form C (#576).
    visa_valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')),
  }).partial().strict().parse(req.body);
  const { date_of_birth, visa_valid_until, ...rest } = b;
  const saved = await prisma.patient.update({ where: { id: who.id }, select: DETAILS, data: { ...rest, ...(visa_valid_until !== undefined ? { visa_valid_until: visa_valid_until || null } : {}), ...(date_of_birth !== undefined ? { date_of_birth: date_of_birth ? new Date(`${date_of_birth}T00:00:00.000Z`) : null } : {}) } });
  // The Log says who changed what: a guest's own save is one of those (#499). Which fields, never their values.
  await prisma.auditLog.create({ data: { admin_id: 'guest', action: 'write', entity_type: 'patients', entity_id: who.id, new_value: { method: 'PUT', path: `/patients/${who.id}/details`, body: { fields: Object.keys(b) } } } }).catch(() => { /* the save itself succeeded */ });
  res.json(saved);
});

// One question on the leaving day (#509): a face and an optional line, kept on the stay and read by the admin in What needs you.
linkRouter.post('/:token/feedback', async (req: Request, res: Response) => {
  const who = await personOf(String(req.params.token));
  if (!who) return gone(res);
  if (who.kind !== 'patient') { res.status(403).json({ error: 'Only a guest answers this.' }); return; }
  const b = z.object({ rating: z.enum(['good', 'fine', 'poor']), note: z.string().trim().max(500).default('') }).strict().parse(req.body);
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const today = new Date(`${centreClock(settings?.timezone || 'Asia/Kolkata').date}T00:00:00.000Z`);
  const stay = await prisma.patientStay.findFirst({ where: { patient_id: who.id, start_date: { lte: today }, end_date: { lte: today, gte: new Date(today.getTime() - 7 * 86400000) } }, orderBy: { end_date: 'desc' } });
  if (!stay) { res.status(404).json({ error: 'There is no stay to answer about yet.' }); return; }
  await prisma.patientStay.update({ where: { id: stay.id }, data: { feedback: { ...b, at: new Date().toISOString() } } });
  res.json({ ok: true });
});

export const ISSUE_KINDS = ['room', 'co_therapist', 'patient_absent', 'sos', 'permission', 'note', 'missing', 'unwell'] as const;
linkRouter.post('/:token/issues', async (req: Request, res: Response) => {
  const who = await personOf(String(req.params.token));
  if (!who) return gone(res);
  if (who.kind === 'patient') { res.status(403).json({ error: 'Issues come from staff.' }); return; }
  const body = z.object({ kind: z.enum(ISSUE_KINDS), note: text.optional(), appointment_id: z.string().uuid().optional(), patient_id: z.string().uuid().optional() }).strict().parse(req.body);
  // A doctor on the round names the guest, not a treatment.
  if (body.patient_id) {
    if (who.kind !== 'doctor' || body.kind !== 'unwell' || body.appointment_id) { res.status(400).json({ error: 'Only a doctor tells the centre about a guest without a treatment.' }); return; }
    const { zone, today } = await centreNow(), id = body.patient_id;
    if (!(await prisma.patientStay.findFirst({ where: { patient_id: id, ...onRound(today, [...(await unwellNow(zone, prisma)).keys()]) } }))) { res.status(404).json({ error: 'Not in house today.' }); return; }
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Patient" WHERE id = ${id} FOR UPDATE`;
      await tellOf(tx, who, id, zone, { kind: 'unwell', note: body.note || null });
    });
    res.status(201).json({ ok: true }); return;
  }
  if (body.appointment_id && !(await prisma.appointment.findFirst({ where: { id: body.appointment_id, ...mine(who) } }))) {
    res.status(404).json({ error: 'Not one of your treatments.' }); return;
  }
  res.status(201).json(await prisma.linkIssue.create({ data: { staff_id: who.id, kind: body.kind, note: body.note || null, appointment_id: body.appointment_id ?? null } }));
});

// The doctor writes the discharge summary from their link (#194): residents
// leaving within three days either side of today. Once the admin marks one
// final it reads but no longer saves.
async function doctorOf(req: Request, res: Response) {
  const who = await personOf(String(req.params.token));
  if (!who) { gone(res); return null; }
  if (who.kind !== 'doctor') { res.status(403).json({ error: inWords('Only a doctor writes discharge summaries.') }); return null; }
  return who;
}
linkRouter.get('/:token/discharges', async (req: Request, res: Response) => {
  if (!(await doctorOf(req, res))) return;
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const today = new Date(`${centreClock(settings?.timezone || 'Asia/Kolkata').date}T00:00:00.000Z`);
  const stays = await prisma.patientStay.findMany({
    where: { end_date: { gte: new Date(today.getTime() - 3 * DAY_MS), lte: new Date(today.getTime() + 3 * DAY_MS) } },
    orderBy: { end_date: 'asc' }, include: { Patient: { select: { name: true } } },
  });
  res.json(stays.filter(owesDischarge).map((s) => ({ stay_id: s.id, name: s.Patient.name, to: s.end_date.toISOString().slice(0, 10), saved: !!s.discharge, final: !!(s.discharge as { final?: boolean } | null)?.final })));
});
linkRouter.get('/:token/discharges/:stayId', async (req: Request, res: Response) => {
  if (!(await doctorOf(req, res))) return;
  const v = await dischargeOf(String(req.params.stayId), prisma);
  if (!v) { res.status(404).json({ error: 'Stay not found' }); return; }
  res.json(v);
});
linkRouter.put('/:token/discharges/:stayId', async (req: Request, res: Response) => {
  const who = await doctorOf(req, res);
  if (!who) return;
  const out = await saveDischarge(String(req.params.stayId), req.body, 'doctor', prisma, who.id);
  if ('error' in out) { res.status(out.error ?? 404).json({ error: out.error === 409 ? 'The centre has made this summary final. Ask them to change it.' : 'Stay not found' }); return; }
  res.json(await dischargeOf(String(req.params.stayId), prisma));
});
linkRouter.get('/:token/discharges/:stayId/pdf', async (req: Request, res: Response) => {
  if (!(await doctorOf(req, res))) return;
  const out = await renderDischarge(String(req.params.stayId), prisma);
  if (!out) { res.status(404).json({ error: 'Stay not found' }); return; }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(out.filename)}"`);
  res.send(out.pdf);
});

// The doctor's round (#423, #1436): everyone in house today, reviews due first:
// a consultation booked today, or none for reviewGap days and none ahead. Each
// visit is one AuditLog row (action 'round') with the doctor's name and time, so
// it is kept, backed up and exported like every other change. The plan written
// here is the patient's plan the admin books from; nothing is booked by itself.
type RoundEntry = { date: string; staff_id: string; by: string; changed: boolean; plan?: string | null };
const centreNow = async () => {
  const zone = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  const todayISO = centreClock(zone).date;
  return { zone, todayISO, today: new Date(`${todayISO}T00:00:00.000Z`) };
};
/** Who the round may read and write: here today and not leaving today; a companion takes no treatments, so is never on it. */
const inHouse = (today: Date): Prisma.PatientStayWhereInput => ({ start_date: { lte: today }, end_date: { gt: today }, companion: false, Patient: { archived_at: null } });
/** The round: everyone in house, and a guest said to be unwell even if they leave today or came for the day. */
const onRound = (today: Date, unwell: string[]): Prisma.PatientStayWhereInput => ({ OR: [inHouse(today), { start_date: { lte: today }, end_date: today, patient_id: { in: unwell }, Patient: { archived_at: null } }] });
/** Today's visits, newest first; an undone one is not a visit. */
const visitsOn = async (todayISO: string, patientIds: string[]) =>
  (await prisma.auditLog.findMany({ where: { action: 'round', entity_type: 'patient', entity_id: { in: patientIds }, timestamp: { gte: new Date(Date.now() - 2 * DAY_MS) } }, orderBy: { timestamp: 'desc' } }))
    .map((r) => ({ id: r.id, patient_id: r.entity_id, timestamp: r.timestamp, was: (r.old_value as { plan?: string | null } | null)?.plan ?? null, ...(r.new_value as unknown as RoundEntry) }))
    .filter((r) => r.date === todayISO);
const seenView = (v: Awaited<ReturnType<typeof visitsOn>>[number] | undefined, zone: string, staffId: string) =>
  v ? { by: v.by, at: v.timestamp.toLocaleTimeString('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' }), changed: v.changed, mine: v.staff_id === staffId } : null;

/**
 * What a review offers in place of typing (#1436): the week just given, or one of the centre's
 * standard plans, each as the words that go in the plan. Words only: the admin still books.
 * What the centre cannot give, or the doctor ruled out for this patient, is left out, and a
 * purification diet is never replaced, as in Plan next week.
 */
async function reviewChoices(stays: Prisma.PatientStayGetPayload<{ include: { Patient: true } }>[], today: Date, given: { patient_id: string; Therapy: { name: string } }[]) {
  const [starters, therapies, diets] = await Promise.all([starterCourses(prisma), prisma.therapy.findMany({ select: { id: true, name: true } }), prisma.dietTemplate.findMany({ select: { id: true, name: true } })]);
  const from = new Date(today.getTime() + DAY_MS).toISOString().slice(0, 10);
  const start = `From ${dayName(from).replace(',', '')}`;
  return new Map(await Promise.all(stays.map(async (s) => {
    const had = new Map<string, number>();
    for (const a of given) if (a.patient_id === s.patient_id) had.set(a.Therapy.name, (had.get(a.Therapy.name) ?? 0) + 1);
    const not = new Set(((s.Patient.treatment_limits as TreatmentLimits | null)?.not_for ?? []).map((n) => n.therapy_id));
    const listed = (lines: [string, number][]) => lines.map(([n, c]) => `${n} ×${c}`).join(', ');
    const { purification } = await planDiet(s.patient_id, from, today.toISOString().slice(0, 10), null, prisma);
    // Treatment days left: tomorrow to the day before leaving. A longer plan is offered only when it is the shortest of its name.
    const left = Math.round((s.end_date.getTime() - today.getTime()) / DAY_MS) - 1;
    const fits = left < 1 ? [] : starters.filter((c) => !c.blocked.length && (c.days <= left || c.days === Math.min(...starters.filter((x) => x.name === c.name).map((x) => x.days))));
    const plans = fits.flatMap((c) => {
      const lines = c.lines.filter((l) => !not.has(l.therapy_id)).map((l): [string, number] => [therapies.find((t) => t.id === l.therapy_id)!.name, l.sessions]);
      const diet = purification ? null : diets.find((d) => d.id === c.diet_template_id)?.name;
      return lines.length ? [{ name: `${c.name}, ${c.days} days`, text: `${start}: ${c.name}, ${c.days} days. ${listed(lines)}.${diet ? ` Diet: ${diet}.` : ''}` }] : [];
    });
    return [s.patient_id, { same: had.size && left >= 1 ? `${start}: same again. ${listed([...had].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))}.` : null, plans, example: starters.some((c) => c.example) }] as const;
  })));
}

async function checkerOf(req: Request, res: Response) {
  const who = await personOf(String(req.params.token));
  if (!who) { gone(res); return null; }
  if (who.kind === 'patient' || !(await checksMornings(who, (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.morning_check))) { res.status(403).json({ error: 'The morning check is not on this link.' }); return null; }
  return who;
}
linkRouter.get('/:token/morning', async (req: Request, res: Response) => {
  const who = await checkerOf(req, res);
  if (who) res.json(await morningList(who, prisma));
});
linkRouter.put('/:token/morning/:patientId', async (req: Request, res: Response) => {
  const who = await checkerOf(req, res);
  if (!who) return;
  const out = await saveCheck(who, String(req.params.patientId), checkBody.parse(req.body), prisma);
  if ('error' in out) { res.status(out.status).json({ error: out.error }); return; }
  res.json(out.row);
});

linkRouter.get('/:token/round', async (req: Request, res: Response) => {
  const who = await doctorOf(req, res);
  if (!who) return;
  const { zone, todayISO, today } = await centreNow();
  const unwell = await unwellNow(zone, prisma);
  const stays = await prisma.patientStay.findMany({ where: onRound(today, [...unwell.keys()]), include: { Patient: true, GuestRoom: { select: { name: true } } } });
  const ids = stays.map((s) => s.patient_id);
  const consults = await prisma.appointment.findMany({
    where: { patient_id: { in: ids }, ...HAPPENING, Therapy: { is_consultation: true } },
    orderBy: [{ scheduled_date: 'asc' }, { start_time: 'asc' }], include: { Staff: { select: { name: true } } },
  });
  const visits = await visitsOn(todayISO, ids);
  const round = stays.map((s) => {
    const mineAll = consults.filter((c) => c.patient_id === s.patient_id);
    const booked = mineAll.find((c) => c.scheduled_date.getTime() === today.getTime());
    const before = mineAll.filter((c) => c.scheduled_date < today);
    const last = before[before.length - 1];
    const ahead = mineAll.some((c) => c.scheduled_date > today);
    const noted = [...before].reverse().find((c) => c.notes?.trim());
    return {
      patient_id: s.patient_id, name: s.Patient.name, room: s.GuestRoom?.name ?? null,
      day: Math.round((today.getTime() - s.start_date.getTime()) / DAY_MS) + 1,
      days: Math.round((s.end_date.getTime() - s.start_date.getTime()) / DAY_MS) + 1,
      due: !booked && !ahead && !(last && today.getTime() - last.scheduled_date.getTime() < reviewGap(s) * DAY_MS),
      booked: booked ? { start_time: booked.start_time, doctor: booked.Staff?.name ?? null } : null,
      last: noted ? { date: noted.scheduled_date.toISOString().slice(0, 10), note: noted.notes } : null,
      plan: s.Patient.doctor_plan,
      seen: seenView(visits.find((v) => v.patient_id === s.patient_id), zone, who.id),
    };
  });
  // What the doctor needs to decide the week (#530): the last readings, the week's treatments by therapy, the diet.
  // ponytail: one small query a patient in house; one query per kind for the whole round if a centre has hundreds in house.
  const given = await prisma.appointment.findMany({
    where: { patient_id: { in: round.map((r) => r.patient_id) }, scheduled_date: { gte: new Date(today.getTime() - 6 * DAY_MS), lte: today }, status: { notIn: ['cancelled', 'no_show'] }, Therapy: { is_consultation: false } },
    select: { patient_id: true, scheduled_date: true, Therapy: { select: { name: true } } },
  });
  const diets = await loadDietsForDay(today, prisma);
  const patients = new Map(stays.map((s) => [s.patient_id, s.Patient]));
  const facts = new Map(await Promise.all(round.map(async (r) => {
    const counts = new Map<string, number>();
    for (const a of given) if (a.patient_id === r.patient_id) counts.set(a.Therapy.name, (counts.get(a.Therapy.name) ?? 0) + 1);
    // The side of the plan the guest's own page shows: a treatment day eats differently from a rest day.
    const treated = !!r.booked || given.some((a) => a.patient_id === r.patient_id && a.scheduled_date.getTime() === today.getTime());
    const p = patients.get(r.patient_id)!;
    const diet = diets.dietFor(p, treated);
    return [r.patient_id, {
      about: [['Came for', stays.find((s) => s.patient_id === r.patient_id)?.concerns], ['Food limits', p.food_limits], ['Medicines', p.medication]].flatMap(([k, v]) => (v?.trim() ? [`${k}: ${v.trim()}`] : [])),
      readings: (await lastReadings(r.patient_id, today, prisma)).map((x) => `${x.text} on ${dayName(x.date)}`),
      treatments: [...counts].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n)).join(', '),
      diet: diet.planName || null,
      meals: mealOrder.filter((m) => diet.meals[m]).map((m) => `${mealLabel[m]}: ${diet.meals[m]}`),
    }] as const;
  })));
  // A plan the desk booked from a signed prescription since a doctor last saw the patient (#1436): marked until the next visit.
  // Only this stay's, and only one that names a doctor; an undone one has another action.
  const [booking, lastSeen] = await Promise.all([
    prisma.auditLog.findMany({ where: { action: 'stay_plan', entity_type: 'patient', entity_id: { in: ids } }, orderBy: { timestamp: 'desc' } }),
    prisma.auditLog.groupBy({ by: ['entity_id'], where: { action: 'round', entity_type: 'patient', entity_id: { in: ids } }, _max: { timestamp: true } }),
  ]);
  const unseen = new Map(stays.flatMap((s) => {
    const before = lastSeen.find((v) => v.entity_id === s.patient_id)?._max.timestamp;
    const row = booking.find((b) => { const o = b.old_value as { date?: string; brief?: unknown } | null; return b.entity_id === s.patient_id && !!o?.brief && (o.date ?? '') >= s.start_date.toISOString().slice(0, 10); });
    const text = row && (!before || row.timestamp > before) ? BOOKED_PLAN.exec((row.old_value as { brief: { now: string } }).brief.now)?.[0] : null;
    return text ? [[s.patient_id, { on: centreClock(zone, row!.timestamp).date, text }] as const] : [];
  }));
  const choices = await reviewChoices(stays.filter((s) => round.some((r) => r.patient_id === s.patient_id && (r.due || r.booked))), today, given);
  // Said to be unwell since a doctor last saw them: first on the round, until a doctor has (#1474). Not their own words: they have seen the guest.
  const sick = (id: string) => {
    const before = lastSeen.find((v) => v.entity_id === id)?._max.timestamp;
    const [first, ...also] = (unwell.get(id) ?? []).filter((u) => u.staff_id !== who.id && (!before || u.time > before)).map(({ time: _, staff_id: _s, ...u }) => u);
    return first ? { ...first, also } : null;
  };
  const turn = (r: (typeof round)[number]) => (sick(r.patient_id) ? -1 : r.due ? 0 : r.booked ? 1 : unseen.has(r.patient_id) ? 2 : 3);
  res.json(round.map((r) => ({ ...r, facts: facts.get(r.patient_id), booked_plan: unseen.get(r.patient_id) ?? null, unwell: sick(r.patient_id), choices: choices.get(r.patient_id) ?? null })).sort((a, b) => turn(a) - turn(b) || (a.booked?.start_time ?? '99').localeCompare(b.booked?.start_time ?? '99') || (a.room ?? '~').localeCompare(b.room ?? '~', 'en', { numeric: true }) || a.name.localeCompare(b.name)));
});
/** Whether today's round still wants this doctor: a guest said to be unwell whom no doctor has seen since, or a round begun and not finished. */
async function roundOpen(staffId: string) {
  const { zone, todayISO, today } = await centreNow();
  const unwell = await unwellNow(zone, prisma);
  const [stays, asked] = await Promise.all([
    prisma.patientStay.findMany({ where: inHouse(today), select: { patient_id: true } }),
    prisma.patientStay.findMany({ where: onRound(today, [...unwell.keys()]), select: { patient_id: true } }),
  ]);
  const last = await prisma.auditLog.groupBy({ by: ['entity_id'], where: { action: 'round', entity_type: 'patient', entity_id: { in: asked.map((s) => s.patient_id) } }, _max: { timestamp: true } });
  const before = (id: string) => last.find((v) => v.entity_id === id)?._max.timestamp;
  if (asked.some(({ patient_id: id }) => (unwell.get(id) ?? []).some((u) => u.staff_id !== staffId && !(before(id)! >= u.time)))) return true;
  const seen = new Set((await visitsOn(todayISO, stays.map((s) => s.patient_id))).map((v) => v.patient_id));
  return seen.size > 0 && stays.some((s) => !seen.has(s.patient_id));
}

/** One visit: `seen: true` is "no change", `plan` is the plan as the doctor leaves it and `was` the text they started from, `seen: false` takes back their own last one today. */
linkRouter.put('/:token/round/:patientId', async (req: Request, res: Response) => {
  const who = await doctorOf(req, res);
  if (!who) return;
  const body = z.union([z.object({ plan: z.string().trim().max(4000), was: z.string().nullable() }).strict(), z.object({ seen: z.boolean() }).strict()]).parse(req.body);
  const { zone, todayISO, today } = await centreNow();
  const unwell = await unwellNow(zone, prisma);
  // Only a patient in house: the link is not a way into every record.
  const stay = await prisma.patientStay.findFirst({ where: { patient_id: String(req.params.patientId), ...onRound(today, [...unwell.keys()]) }, include: { Patient: true } });
  if (!stay) { res.status(404).json({ error: 'Not in house today.' }); return; }
  const id = stay.patient_id;
  const now = stay.Patient.doctor_plan;
  const visits = await visitsOn(todayISO, [id]);
  // Writes only over the text it was told about: the desk or another doctor may have written since (#1436).
  const writePlan = async (tx: Prisma.TransactionClient, from: string | null, to: string | null) => (await tx.patient.updateMany({ where: { id, doctor_plan: from }, data: { doctor_plan: to } })).count === 1;
  if ('seen' in body && !body.seen) {
    const last = visits.find((v) => v.staff_id === who.id);
    if (!last) { res.status(404).json({ error: 'Nothing of yours to undo today.' }); return; }
    const undone = await prisma.$transaction(async (tx) => {
      if (last.changed && !(await writePlan(tx, last.plan ?? null, last.was))) return false;
      // A tap sent twice on a poor signal is one visit, so one Undo takes back both.
      const back = last.changed ? [last.id] : visits.filter((v) => v.staff_id === who.id && !v.changed && last.timestamp.getTime() - v.timestamp.getTime() < 60000).map((v) => v.id);
      await tx.auditLog.updateMany({ where: { id: { in: back } }, data: { action: 'round_undone' } });
      return true;
    });
    if (!undone) { res.status(409).json({ error: 'The plan was changed again since. Open it and write what you want.' }); return; }
  } else {
    const plan = 'plan' in body ? body.plan || null : now;
    const changed = plan !== now;
    // Seen already today and nothing new to say: the first visit stands, unless the desk booked a plan since.
    const bookedSince = visits.length ? await prisma.auditLog.count({ where: { action: 'stay_plan', entity_type: 'patient', entity_id: id, timestamp: { gt: visits[0].timestamp } } }) : 0;
    const unwellSince = visits.length && (unwell.get(id) ?? []).some((u) => u.staff_id !== who.id && u.time > visits[0].timestamp);
    if (changed || !visits.length || bookedSince || unwellSince) {
      const entry: RoundEntry = { date: todayISO, staff_id: who.id, by: who.name, changed, ...(changed ? { plan } : {}) };
      const from = 'was' in body ? body.was : now;
      const saved = await prisma.$transaction(async (tx) => {
        if (changed && !(await writePlan(tx, from, plan))) return false;
        await tx.auditLog.create({ data: { admin_id: who.id, action: 'round', entity_type: 'patient', entity_id: id, ...(changed ? { old_value: { plan: from } } : {}), new_value: entry } });
        return true;
      });
      if (!saved) { res.status(409).json({ error: 'The plan changed while you were writing. Nothing was saved.', plan: (await prisma.patient.findUniqueOrThrow({ where: { id }, select: { doctor_plan: true } })).doctor_plan }); return; }
    }
  }
  const after = await prisma.patient.findUniqueOrThrow({ where: { id }, select: { doctor_plan: true } });
  res.json({ patient_id: id, plan: after.doctor_plan, seen: seenView((await visitsOn(todayISO, [id]))[0], zone, who.id) });
});
