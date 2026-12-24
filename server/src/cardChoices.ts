/**
 * The treatment card's lists (#136): for one treatment, the times, therapists,
 * rooms and treatments it could change to. Every option is put through the same
 * guard a booking goes through, so the card never offers what a save would
 * refuse. The browser only shows these.
 */
import type { PrismaClient } from '@prisma/client';
import { centreClock, centreClosed, eventHitsDay, onOwnClass, type RequiredEventRow, gives, hoursOn, offOnDay, overlaps, staffAwayOnDay, type EventRow, NO_TREATMENTS } from './availability.js';
import { HAPPENING, beforeConsultation, findConflict, loadDay, oncePerCourse, softWarnings, type Action, type Candidate, type Soft, type TreatmentLimits } from './appointmentGuard.js';
import { inWords } from './words.js';

export type Kind = 'time' | 'staff' | 'room' | 'therapy';
/** `now` marks the treatment as it stands, listed first so the admin sees what they change from (#201). */
export type Choice = { label: string; hint?: string; best?: boolean; now?: boolean; change: Record<string, unknown> };

const toM = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Inside a therapist's or room's own weekly hours. With none set they keep the centre's (#1418), which every caller walks and the guard refuses outside of. */
const works = (weekly: unknown, day: Date, start: number, minutes: number) => {
  const h = hoursOn(weekly, day);
  if (h === undefined) return true;
  return h !== null && start >= h.s && start + minutes <= h.e;
};

/** Where the morning ends, for saying which half of the day has no time. */
const NOON = 13 * 60;

/** How many rows a list shows: enough to choose, few enough to read on a phone. */
const MAX = 5;
const DAY_MS = 86400000;
/** "1 h 45", "30 min": a move said the way the admin would. */
const span = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ''}`);
/** "Tue 29 Sep", for an option on another day. */
const dayLabel = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');

export async function cardChoices(appointmentId: string, kind: Kind, nowMinutes: number | null, prisma: PrismaClient, seat?: string, why: string[] = []): Promise<Choice[] | null> {
  const a = await prisma.appointment.findUnique({ where: { id: appointmentId } });
  if (!a) return null;
  const ctx = await loadDay(a.scheduled_date, prisma);
  const base: Candidate = {
    id: a.id, scheduled_date: a.scheduled_date, start_time: a.start_time, duration_minutes: a.duration_minutes,
    staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, patient_id: a.patient_id, therapy_id: a.therapy_id,
  };
  const fits = (c: Partial<Candidate>) => !findConflict({ ...base, ...c }, ctx);
  const out: Choice[] = [];

  const nameOf = (list: { id: string; name: string }[], id: string | null) => list.find((x) => x.id === id)?.name || '';
  const start = toM(a.start_time);

  if (kind === 'time') {
    out.push({ label: `${a.start_time} to ${hm(start + a.duration_minutes)}`, now: true, change: {} });
    const open = toM(ctx.settings?.opening_time || '09:00');
    const close = toM(ctx.settings?.closing_time || '18:00');
    const team = ctx.staff.filter((x) => x.id === a.staff_id || a.co_staff_ids.includes(x.id));
    const rooms = ctx.rooms.filter((r) => r.is_active);
    /** The first times from `from` on `day` that fit, in `roomIds`, as options. */
    const scan = (day: Date, dayCtx: typeof ctx, from: number, roomIds: (string | null)[], limit: number, label: (t: number, room: string | null) => string) => {
      const found: Choice[] = [];
      for (let t = Math.ceil(from / 15) * 15; t + a.duration_minutes <= close && found.length < limit; t += 15) {
        if (!team.every((x) => works(x.weekly_schedule, day, t, a.duration_minutes))) continue;
        for (const roomId of roomIds) {
          const room = rooms.find((x) => x.id === roomId);
          if (room && !works(room.weekly_schedule, day, t, a.duration_minutes)) continue;
          const change: Record<string, unknown> = { start_time: hm(t) };
          if (roomId !== a.room_id) change.room_id = roomId;
          if (day.getTime() !== a.scheduled_date.getTime()) change.scheduled_date = day.toISOString().slice(0, 10);
          if (day.getTime() === a.scheduled_date.getTime() && t === start && roomId === a.room_id) continue;
          if (findConflict({ ...base, scheduled_date: day, start_time: hm(t), room_id: roomId }, dayCtx)) continue;
          found.push({ label: label(t, roomId), change });
          break;
        }
      }
      return found;
    };
    // Later the same day, same therapist and room: what "running late" and "move" need most.
    // From now on today, never into the past.
    const from = Math.max(open, nowMinutes ?? open);
    const sameRoom = scan(a.scheduled_date, ctx, from, [a.room_id], 3, (t) => `${hm(t)} to ${hm(t + a.duration_minutes)}`)
      .map((c) => { const diff = toM(String(c.change.start_time)) - start; return { ...c, hint: `${span(Math.abs(diff))} ${diff > 0 ? 'later' : 'earlier'}` }; });
    // Another room today, for when this one is the problem (#201).
    const taken = new Set(sameRoom.map((c) => c.change.start_time));
    const otherRooms = scan(a.scheduled_date, ctx, from, rooms.map((r) => r.id).filter((id) => id !== a.room_id), 4, (t, r) => `${hm(t)} to ${hm(t + a.duration_minutes)}`)
      .map((c) => ({ ...c, hint: `Same day, in ${nameOf(rooms, String(c.change.room_id))}` }))
      .filter((c) => !taken.has(c.change.start_time)).slice(0, 2);
    // The next days the same therapist and room are free at a similar hour.
    // Only while the resident is staying: the scheduler never books outside a stay (#142).
    const stays = await prisma.patientStay.findMany({ where: { patient_id: a.patient_id } });
    const later: Choice[] = [];
    for (let d = 1; d <= 7 && later.length < 2; d++) {
      const day = new Date(a.scheduled_date.getTime() + d * DAY_MS);
      if (stays.length && !stays.some((x) => x.start_date <= day && day <= x.end_date)) continue;
      const dayCtx = await loadDay(day, prisma);
      const [c] = scan(day, dayCtx, Math.max(open, start - 60), [a.room_id], 1, (t) => `${dayLabel(day)}, ${hm(t)}`);
      if (c) later.push({ ...c, hint: 'Another day' });
    }
    // The lists above stop at the earliest few, so each half of the day is asked about too: its first time, or why it has none.
    const extra: Choice[] = [];
    for (const [part, lo, hi] of [['this morning', from, Math.min(NOON, close)], ['this afternoon', Math.max(from, NOON), close]] as const) {
      const inPart = (c: Choice) => { const t = toM(String(c.change.start_time)); return t >= lo && t < hi; };
      if (lo >= hi || (start >= lo && start < hi) && part === 'this morning' || [...sameRoom, ...otherRooms].some(inPart)) continue;
      const [same] = scan(a.scheduled_date, ctx, lo, [a.room_id, ...rooms.map((r) => r.id).filter((id) => id !== a.room_id)], 1, (t) => `${hm(t)} to ${hm(t + a.duration_minutes)}`).filter(inPart);
      if (same) {
        extra.push({ ...same, hint: same.change.room_id ? `Same day, in ${nameOf(rooms, String(same.change.room_id))}` : `${span(toM(String(same.change.start_time)) - start)} later` });
        continue;
      }
      const reason = whyNotThen(ctx, a.scheduled_date, team, base, lo, hi, part, close);
      why.push(reason);
      // Someone else may open it up (the same therapy, any trained therapist).
      const therapy = ctx.therapies.find((x) => x.id === a.therapy_id);
      const without = { ...ctx, appointments: ctx.appointments.filter((x) => x.id !== a.id) };
      for (let t = Math.ceil(lo / 15) * 15; therapy && t < hi && t + a.duration_minutes <= close; t += 15) {
        const s = assign(without, a.scheduled_date, t, { ...therapy, duration_minutes: a.duration_minutes }, a.patient_id, { room_id: a.room_id ?? undefined });
        if (!s || team.some((x) => x.id === s.staff_id && !s.co_staff_ids.length)) continue;
        extra.push({ label: `${s.start_time} to ${hm(t + a.duration_minutes)}`, hint: `With ${s.staff_name}`, change: { start_time: s.start_time, staff_id: s.staff_id, co_staff_ids: s.co_staff_ids, room_id: s.room_id } });
        break;
      }
    }
    const options = [...sameRoom, ...otherRooms, ...extra, ...later];
    if (options.length) options[0].best = true;
    return [...out, ...options];
  }

  // The list's first row: the treatment as it stands (#201).
  if (kind === 'staff') out.push({ label: [a.staff_id, ...a.co_staff_ids].map((id) => nameOf(ctx.staff, id)).filter(Boolean).join(' and ') || inWords('No therapist'), now: true, change: {} });
  if (kind === 'room') out.push({ label: nameOf(ctx.rooms, a.room_id) || 'No room', now: true, change: {} });
  if (kind === 'therapy') {
    const t = ctx.therapies.find((x) => x.id === a.therapy_id);
    out.push({ label: `${t?.name || 'Treatment'} · ${a.duration_minutes} min`, now: true, change: {} });
  }
  const offered = () => out.length - 1;

  // One of two (#873): replace only `seat`, the partner stays. Nobody free then: another
  // time today or the next free day with the partner, or cancel; nothing moves until tapped.
  const team = [a.staff_id, ...a.co_staff_ids].filter((x): x is string => Boolean(x));
  if (kind === 'staff' && seat && team.length > 1 && team.includes(seat)) {
    const held = ctx.therapies.find((x) => x.id === a.therapy_id);
    const swap = (sid: string) => (a.staff_id === seat ? { staff_id: sid } : { co_staff_ids: a.co_staff_ids.map((id) => (id === seat ? sid : id)) });
    const partners = team.filter((id) => id !== seat).map((id) => nameOf(ctx.staff, id)).join(' and ');
    out[0] = { label: nameOf(ctx.staff, seat), now: true, change: {} };
    const able = (dayCtx: typeof ctx) => dayCtx.staff.filter((s) => s.is_active && !team.includes(s.id) && held && gives(s, held));
    for (const s of able(ctx)) {
      if (!works(s.weekly_schedule, a.scheduled_date, start, a.duration_minutes)) continue;
      if (fits(swap(s.id))) out.push({ label: s.name, best: offered() === 0, change: swap(s.id) });
      if (offered() >= MAX) break;
    }
    if (offered()) return out;
    const close = toM(ctx.settings?.closing_time || '18:00');
    const open = toM(ctx.settings?.opening_time || '09:00');
    const rooms = [a.room_id, ...ctx.rooms.filter((r) => r.is_active && r.id !== a.room_id).map((r) => r.id)];
    /** The first time on `day` from `from` where the partner, someone trained and a room are free. */
    const first = (day: Date, dayCtx: typeof ctx, from: number) => {
      for (let t = Math.ceil(from / 15) * 15; t + a.duration_minutes <= close; t += 15) {
        if (day.getTime() === a.scheduled_date.getTime() && t === start) continue;
        for (const s of able(dayCtx)) {
          if (!works(s.weekly_schedule, day, t, a.duration_minutes)) continue;
          for (const room of rooms) {
            const c = { start_time: hm(t), room_id: room, ...swap(s.id) };
            if (!findConflict({ ...base, scheduled_date: day, ...c }, dayCtx)) return { t, s, c };
          }
        }
      }
      return null;
    };
    const today = first(a.scheduled_date, ctx, Math.max(open, nowMinutes ?? open));
    if (today) out.push({ label: `Today ${hm(today.t)}, with ${partners} and ${today.s.name}`, best: true, change: today.c });
    const stays = await prisma.patientStay.findMany({ where: { patient_id: a.patient_id } });
    for (let d = 1; d <= 7; d++) {
      const day = new Date(a.scheduled_date.getTime() + d * DAY_MS);
      if (stays.length && !stays.some((x) => x.start_date <= day && day <= x.end_date)) continue;
      const next = first(day, await loadDay(day, prisma), open);
      if (next) { out.push({ label: `${dayLabel(day)} ${hm(next.t)}, with ${partners} and ${next.s.name}`, best: !today, change: { ...next.c, scheduled_date: day.toISOString().slice(0, 10) } }); break; }
    }
    out.push({ label: 'Cancel this treatment', hint: 'Kept as cancelled, can be undone', change: { status: 'cancelled' } });
    return out;
  }

  if (kind === 'staff') {
    const held = ctx.therapies.find((x) => x.id === a.therapy_id);
    for (const s of ctx.staff) {
      if (!s.is_active || s.id === a.staff_id || a.co_staff_ids.includes(s.id)) continue;
      // Only someone who can give it.
      if (!held || !gives(s, held)) continue;
      if (!works(s.weekly_schedule, a.scheduled_date, toM(a.start_time), a.duration_minutes)) continue;
      if (fits({ staff_id: s.id })) out.push({ label: s.name, best: offered() === 0, change: { staff_id: s.id } });
      if (offered() >= MAX) break;
    }
    return out;
  }

  if (kind === 'room') {
    for (const r of ctx.rooms) {
      if (!r.is_active || r.id === a.room_id) continue;
      if (!works(r.weekly_schedule, a.scheduled_date, toM(a.start_time), a.duration_minutes)) continue;
      if (fits({ room_id: r.id })) out.push({ label: r.name, best: offered() === 0, change: { room_id: r.id } });
      if (offered() >= MAX) break;
    }
    return out;
  }

  // Another treatment in the same time, with the same therapist and room.
  for (const t of ctx.therapies) {
    if (t.id === a.therapy_id) continue;
    const staffOk = [a.staff_id, ...a.co_staff_ids].filter(Boolean).every((id) => {
      const s = ctx.staff.find((x) => x.id === id);
      return !s || gives(s, t);
    });
    if (!staffOk) continue;
    if (fits({ therapy_id: t.id, duration_minutes: t.duration_minutes })) {
      out.push({ label: `${t.name} · ${t.duration_minutes} min`, change: { therapy_id: t.id, duration_minutes: t.duration_minutes } });
    }
    if (offered() >= MAX) break;
  }
  return out;
}

/** Why the same team has no start in [lo, hi): one line, the first cause that holds. */
function whyNotThen(ctx: Ctx, day: Date, team: Ctx['staff'], base: Candidate, lo: number, hi: number, part: string, close: number): string {
  const len = base.duration_minutes;
  const starts: number[] = [];
  for (let t = Math.ceil(lo / 15) * 15; t < hi && t + len <= close; t += 15) starts.push(t);
  if (!starts.length) return `No time ${part}: ${span(len)} would run past closing at ${hm(close)}.`;
  const inAt = (x: Ctx['staff'][number], t: number) => works(x.weekly_schedule, day, t, len) && !staffAwayOnDay(ctx.timeOff, x, day).some((b) => overlaps(b.s, b.e, t, t + len));
  for (const x of team) {
    if (starts.some((t) => inAt(x, t))) continue;
    // Where the absence that lasts to closing begins: "leaves at 14:00".
    const away = staffAwayOnDay(ctx.timeOff, x, day);
    let gone = close;
    for (let b = away.find((y) => y.s < gone && y.e >= gone); b; b = away.find((y) => y.s < gone && y.e >= gone)) gone = b.s;
    return gone > toM(ctx.settings?.opening_time || '09:00') && gone < close ? `No time ${part}: ${x.name} leaves at ${hm(gone)}.` : `No time ${part}: ${x.name} is not in.`;
  }
  const names = team.map((x) => x.name).join(' and ');
  const both = starts.filter((t) => team.every((x) => inAt(x, t)));
  if (!both.length) return `No time ${part}: ${names} are not in together.`;
  const free = both.filter((t) => !findConflict({ ...base, start_time: hm(t), room_id: null, staff_id: null, co_staff_ids: [] }, ctx));
  if (!free.length) return inWords(`No time ${part}: the patient is not free.`);
  if (!free.some((t) => !findConflict({ ...base, start_time: hm(t), room_id: null }, ctx))) return `No time ${part}: ${team.length > 1 ? `${names} are never free together` : `${names} is booked`}.`;
  return `No time ${part}: no room is free.`;
}

export type Suggestion = {
  patient_id: string; patient_name: string; therapy_id: string; therapy_name: string;
  start_time: string; duration_minutes: number; staff_id: string; staff_name: string; co_staff_ids: string[]; room_id: string; room_name: string;
};

/**
 * Who to book next from the + button (#136): residents in house with the
 * fewest treatments so far in their stay, each with their own therapy (the one
 * they had last) at its first time from now that the guard accepts.
 */
/** With `pick`, one resident and therapy chosen by the admin ("Someone else…", #273 H2): their next free times instead. */
export async function bookingSuggestions(dayISO: string, nowMinutes: number | null, prisma: PrismaClient, limit = 3, pick?: { patient_id: string; therapy_id: string }): Promise<Suggestion[]> {
  const day = new Date(`${dayISO}T00:00:00.000Z`);
  const ctx = await loadDay(day, prisma);
  const stays = await prisma.patientStay.findMany({ where: { start_date: { lte: day }, end_date: { gte: day }, ...(pick && { patient_id: pick.patient_id }) } });
  const ids = stays.map((s) => s.patient_id);
  const history = await prisma.appointment.findMany({
    where: { patient_id: { in: ids }, status: { notIn: ['cancelled', 'no_show'] } },
    orderBy: { scheduled_date: 'desc' },
    select: { patient_id: true, therapy_id: true, scheduled_date: true },
  });
  const ranked = pick ? stays.slice(0, 1).map((stay) => ({ stay, done: 0, therapy_id: pick.therapy_id })) : stays
    .map((s) => {
      const theirs = history.filter((h) => h.patient_id === s.patient_id);
      const done = theirs.filter((h) => h.scheduled_date >= s.start_date && h.scheduled_date <= day).length;
      return { stay: s, done, therapy_id: theirs[0]?.therapy_id };
    })
    .filter((r) => r.therapy_id)
    .sort((a, b) => a.done - b.done);

  const open = toM(ctx.settings?.opening_time || '09:00');
  const close = toM(ctx.settings?.closing_time || '18:00');
  const from = Math.ceil(Math.max(open, nowMinutes ?? open) / 15) * 15;
  const out: Suggestion[] = [];
  for (const r of ranked) {
    const therapy = ctx.therapies.find((t) => t.id === r.therapy_id);
    if (!therapy) continue;
    // ponytail: first fit by time, then therapist, then room; the planner's scoring if a centre asks for better.
    for (let t = from; t + therapy.duration_minutes <= close; t += 15) {
      const a = assign(ctx, day, t, therapy, r.stay.patient_id);
      if (!a) continue;
      out.push(a);
      if (!pick || out.length >= limit) break;
    }
    if (out.length >= limit) break;
  }
  return out;
}

type Ctx = Awaited<ReturnType<typeof loadDay>>;

/** The first therapist (and co-therapists) and room the guard accepts for this patient and therapy at `t`. */
function assign(ctx: Ctx, day: Date, t: number, therapy: Ctx['therapies'][number], patientId: string, preferred?: { staff_id?: string; room_id?: string; only?: boolean }): Suggestion | null {
  const staff = ctx.staff.filter((s) => s.is_active && gives(s, therapy));
  const rooms = ctx.rooms.filter((x) => x.is_active);
  const first = <T extends { id: string }>(l: T[], id?: string) => (id ? [...l.filter((x) => x.id === id), ...l.filter((x) => x.id !== id)] : l);
  // Their own therapist is the first choice everywhere, never the only one (#1043).
  const lead = preferred?.staff_id ?? ctx.patients.find((x) => x.id === patientId)?.preferred_staff_id ?? undefined;
  const leads = preferred?.only ? staff.filter((s) => s.id === lead) : first(staff, lead);
  // What the guard refuses comes from the patient, the room or the team, each apart from the others. Asked one at a time it is
  // the same answer without trying every therapist in every room, which took a 28 day plan over ten seconds (#1428).
  const bare: Candidate = { scheduled_date: day, start_time: hm(t), duration_minutes: therapy.duration_minutes, staff_id: null, co_staff_ids: [], room_id: null, patient_id: patientId, therapy_id: therapy.id };
  if (findConflict(bare, ctx)) return null;
  const room = first(rooms, preferred?.room_id).find((r) => works(r.weekly_schedule, day, t, therapy.duration_minutes) && !findConflict({ ...bare, room_id: r.id }, ctx));
  if (!room) return null;
  for (const s of leads) {
    if (!works(s.weekly_schedule, day, t, therapy.duration_minutes)) continue;
    const c: Candidate = { ...bare, staff_id: s.id };
    const alone = findConflict(c, ctx);
    if (alone && alone.reason !== 'STAFF_SHORT') continue;
    // A therapy given by two or more: add each further therapist the guard has nothing against but the head count.
    const co: string[] = [];
    for (const o of staff) {
      if (co.length >= (therapy.staff_required ?? 1) - 1) break;
      if (o.id === s.id || !works(o.weekly_schedule, day, t, therapy.duration_minutes)) continue;
      const short = findConflict({ ...c, co_staff_ids: [...co, o.id] }, ctx);
      if (!short || short.reason === 'STAFF_SHORT') co.push(o.id);
    }
    c.co_staff_ids = co;
    if (findConflict(c, ctx)) continue;
    const p = ctx.patients.find((x) => x.id === patientId);
    return { patient_id: c.patient_id, patient_name: p?.name || '', therapy_id: therapy.id, therapy_name: therapy.name, start_time: c.start_time, duration_minutes: c.duration_minutes, staff_id: s.id, staff_name: [s, ...co.map((id) => staff.find((x) => x.id === id)!)].map((x) => x.name).join(' and '), co_staff_ids: co, room_id: room.id, room_name: room.name };
  }
  return null;
}

export type Option = { id: string; name: string; free: boolean; why?: string };
/** A therapist's first free time from the day on: today's, or a later day of the stay. */
export type FirstChoice = { staff_id: string; staff_name: string; date: string; start_time: string; their_therapist: boolean };
export type BookingOptions = { times: Suggestion[]; staff: Option[]; rooms: Option[]; why?: string; actions: Action[]; warnings: Soft[]; their_therapist_id?: string | null; first_choice?: FirstChoice | null; sooner?: (Suggestion & { date: string }) | null };

/**
 * The one booking sheet's lists (#285 story 5): every free time for this patient
 * and therapy that day, best first, and for the chosen time each therapist and
 * room with whether it is free and, if not, why. Busy ones are listed, greyed in
 * the app, so a clash is never picked by accident.
 */
export async function bookingOptions(dayISO: string, nowMinutes: number | null, pick: { patient_id: string; therapy_id: string; staff_id?: string }, at: string | undefined, prisma: PrismaClient): Promise<BookingOptions | null> {
  const day = new Date(`${dayISO}T00:00:00.000Z`);
  const ctx = await loadDay(day, prisma);
  const therapy = ctx.therapies.find((t) => t.id === pick.therapy_id);
  const patient = ctx.patients.find((x) => x.id === pick.patient_id);
  if (!therapy || !patient) return null;
  const stay = await prisma.patientStay.findFirst({ where: { patient_id: patient.id, start_date: { lte: day }, end_date: { gte: day } } });
  if (!stay) return { times: [], staff: [], rooms: [], ...(await notStaying(patient.id, day, prisma)), warnings: [] };
  const open = toM(ctx.settings?.opening_time || '09:00');
  const close = toM(ctx.settings?.closing_time || '18:00');
  // The therapist picked, else their own: that one's times; anyone's when they have none that day (#1043).
  const lead = pick.staff_id ?? patient.preferred_staff_id ?? undefined;
  const listFor = (only: boolean) => {
    const out: Suggestion[] = [];
    // ponytail: every quarter hour of the day, each checked once; fine for a centre's size.
    for (let t = Math.ceil(Math.max(open, nowMinutes ?? open) / 15) * 15; t + therapy.duration_minutes <= close; t += 15) {
      const a = assign(ctx, day, t, therapy, patient.id, lead ? { staff_id: lead, only } : undefined);
      if (a) out.push(a);
    }
    return out;
  };
  const anyone = listFor(false);
  const theirs = lead ? listFor(true) : [];
  const times = theirs.length ? theirs : anyone;
  let first_choice: FirstChoice | null = null;
  if (lead) {
    const later = theirs.length ? null : await nextFreeSlot(day, stay.end_date, therapy, patient.id, prisma, lead);
    const at0 = theirs[0] ? { date: dayISO, start_time: theirs[0].start_time } : later && { date: later.date.toISOString().slice(0, 10), start_time: later.start_time };
    const who = ctx.staff.find((s) => s.id === lead);
    if (at0 && who) first_choice = { staff_id: lead, staff_name: who.name, ...at0, their_therapist: lead === patient.preferred_staff_id };
  }
  // Someone else free sooner than the first choice: one tap takes it.
  const early = anyone.find((a) => a.staff_id !== lead);
  const sooner = first_choice && early && (first_choice.date > dayISO || early.start_time < first_choice.start_time) ? { ...early, date: dayISO } : null;
  const once = await oncePerCourse({ patient_id: patient.id, therapy_id: therapy.id, scheduled_date: day }, prisma);
  const early_consult = await beforeConsultation({ patient_id: patient.id, therapy_id: therapy.id, scheduled_date: day, start_time: at }, prisma);
  const warnings = [...softWarnings({ patient_id: patient.id, therapy_id: therapy.id }, ctx), ...(once ? [once] : []), ...(early_consult ? [early_consult] : [])];
  if (!times.length) return { times, staff: [], rooms: [], ...(await noTimeWhy(ctx, day, nowMinutes, therapy, patient, stay, prisma)), warnings, their_therapist_id: patient.preferred_staff_id, first_choice, sooner };
  const chosen = times.find((x) => at && x.start_time >= at) || times[0];
  const base: Candidate = { scheduled_date: day, start_time: chosen.start_time, duration_minutes: chosen.duration_minutes, staff_id: chosen.staff_id, co_staff_ids: chosen.co_staff_ids, room_id: chosen.room_id, patient_id: patient.id, therapy_id: therapy.id };
  const t0 = toM(chosen.start_time);
  const staff: Option[] = ctx.staff.filter((s) => s.is_active && gives(s, therapy)).map((s) => {
    const off = !works(s.weekly_schedule, day, t0, therapy.duration_minutes);
    const c = off ? null : findConflict({ ...base, staff_id: s.id, co_staff_ids: base.co_staff_ids?.map((id) => (id === s.id ? base.staff_id! : id)) }, ctx);
    return { id: s.id, name: s.name, free: !off && !c, why: off ? 'not working then' : c?.reason === 'STAFF_BUSY' ? 'has a treatment' : c?.reason === 'STAFF_OFF' ? 'not in' : c?.reason === 'STAFF_IN_EVENT' ? 'in an event' : c ? c.message : undefined };
  });
  const rooms: Option[] = ctx.rooms.filter((r) => r.is_active).map((r) => {
    const off = !works(r.weekly_schedule, day, t0, therapy.duration_minutes);
    const c = off ? null : findConflict({ ...base, room_id: r.id }, ctx);
    return { id: r.id, name: r.name, free: !off && !c, why: off ? 'closed then' : c?.reason === 'ROOM_BUSY' ? 'in use' : c?.reason === 'ROOM_OFF' ? 'out of use' : c ? c.message : undefined };
  });
  const byFree = (a: Option, b: Option) => Number(b.free) - Number(a.free) || a.name.localeCompare(b.name);
  return { times, staff: staff.sort(byFree), rooms: rooms.sort(byFree), actions: [], warnings, their_therapist_id: patient.preferred_staff_id, first_choice, sooner };
}

/** The patient's stay nearest the day, said in words, with a way forward: go to a day they are here, or change the stay (#330). */
export async function notStaying(patientId: string, day: Date, prisma: PrismaClient): Promise<{ why: string; actions: Action[] }> {
  const stays = await prisma.patientStay.findMany({ where: { patient_id: patientId } });
  const gap = (s: { start_date: Date; end_date: Date }) => (day < s.start_date ? s.start_date.getTime() - day.getTime() : day.getTime() - s.end_date.getTime());
  const near = [...stays].sort((a, b) => gap(a) - gap(b))[0];
  const change: Action = { kind: 'change_stay', label: 'Change their stay', patient_id: patientId };
  if (!near) return { why: 'They have no stay yet.', actions: [change] };
  const go = day < near.start_date ? near.start_date : near.end_date;
  return {
    why: `Their stay runs ${dayLabel(near.start_date)} to ${dayLabel(near.end_date)}.`,
    actions: [{ kind: 'set_date', label: `Go to ${dayLabel(go)}`, date: go.toISOString().slice(0, 10) }, change],
  };
}

/** The first time on a later day of the stay (to a fortnight on) that the patient, a therapist and a room are all free. */
async function nextFreeSlot(day: Date, stayEnd: Date, therapy: Ctx['therapies'][number], patientId: string, prisma: PrismaClient, onlyStaffId?: string): Promise<{ date: Date; start_time: string } | null> {
  for (let d = 1; d <= 14; d++) {
    const next = new Date(day.getTime() + d * DAY_MS);
    if (next > stayEnd) return null;
    const ctx = await loadDay(next, prisma);
    // The guard refuses a closed day (CENTER_HOLIDAY), so offering one would fail on tap (#344, #393).
    if (centreClosed(ctx.settings, ctx.timeOff, next)) continue;
    const open = toM(ctx.settings?.opening_time || '09:00');
    const close = toM(ctx.settings?.closing_time || '18:00');
    for (let t = Math.ceil(open / 15) * 15; t + therapy.duration_minutes <= close; t += 15) {
      const a = assign(ctx, next, t, therapy, patientId, onlyStaffId ? { staff_id: onlyStaffId, only: true } : undefined);
      if (a) return { date: next, start_time: a.start_time };
    }
  }
  return null;
}

/**
 * Too few of the people who give a therapy are in that day (#476): leave or
 * hours, not a full diary. "No free time" would send the admin hunting for a time.
 */
function fewIn(ctx: Ctx, day: Date, therapy: Ctx['therapies'][number], patient: Ctx['patients'][number]): string | null {
  const gendered = therapy.requires_gender_match && ctx.settings?.enforce_gender_match !== false;
  const needed = therapy.staff_required ?? 1;
  const open = toM(ctx.settings?.opening_time || '09:00');
  const close = toM(ctx.settings?.closing_time || '18:00');
  const inThen = ctx.staff.filter((s) => s.is_active && gives(s, therapy) && (!gendered || s.gender === patient.gender)).filter((s) => {
    const away = staffAwayOnDay(ctx.timeOff, s, day);
    for (let t = open; t + therapy.duration_minutes <= close; t += 15) if (!away.some((b) => overlaps(b.s, b.e, t, t + therapy.duration_minutes))) return true;
    return false;
  });
  if (inThen.length >= needed) return null;
  const first = patient.name.split(' ')[0];
  const who = therapy.is_consultation ? 'a doctor' : `${needed === 1 ? inWords('a therapist') : inWords(`${needed} therapists`)}${gendered ? ` of ${first}'s gender` : ''}`;
  return `${therapy.name} needs ${who}, and ${inThen.length ? `only ${inThen.map((s) => s.name).join(' and ')} ${inThen.length === 1 ? 'is' : 'are'} in` : 'nobody who gives it is in'} that day.`;
}

/** Why a chosen therapy has no time that day, and what to do about it: never only text over a greyed button (#330). */
async function noTimeWhy(ctx: Ctx, day: Date, nowMinutes: number | null, therapy: Ctx['therapies'][number], patient: Ctx['patients'][number], stay: { end_date: Date }, prisma: PrismaClient): Promise<{ why: string; actions: Action[] }> {
  const other: Action = { kind: 'other_therapy', label: 'Try another therapy' };
  const team = await whyNoTime(day.toISOString().slice(0, 10), { patient_id: patient.id, therapy_id: therapy.id }, prisma);
  if (team) {
    const gendered = therapy.requires_gender_match && ctx.settings?.enforce_gender_match !== false;
    const needed = therapy.staff_required ?? 1;
    const able = ctx.staff.filter((s) => s.is_active && gives(s, therapy)).length;
    // The gender rule is the cause when, without it, there would be enough hands.
    if (gendered && able >= needed) {
      return { why: team, actions: [
        { kind: 'add_staff', label: inWords(`Add a ${patient.gender === 'female' ? 'female' : 'male'} therapist`), gender: patient.gender, therapy_id: therapy.id },
        { kind: 'allow_any_gender', label: `Allow any gender for ${therapy.name.replace(/_/g, ' ')}`, therapy_id: therapy.id },
        other,
      ] };
    }
    return { why: team, actions: [{ kind: 'add_staff', label: therapy.is_consultation ? 'Add a doctor' : inWords('Add a therapist'), therapy_id: therapy.id }, other] };
  }
  // No room has everything the therapy needs: the cause, and the fix filled in (#544). A consultation needs a BP monitor and an examination bed, which a therapy room rarely has.
  const needs = therapy.required_amenities ?? [];
  const live = ctx.rooms.filter((r) => r.is_active !== false);
  if (needs.length && !live.some((r) => needs.every((a) => r.amenities.includes(a)))) {
    const say = needs.map((a) => a.replace(/_/g, ' '));
    const list = say.length > 1 ? `${say.slice(0, -1).join(', ')} and ${say[say.length - 1]}` : say[0];
    return { why: `No room has ${list}, so ${therapy.name.replace(/_/g, ' ')} cannot be booked yet.`, actions: [{ kind: 'add_room', label: 'Add a room that has them', amenities: needs }, other] };
  }
  const next = await nextFreeSlot(day, stay.end_date, therapy, patient.id, prisma);
  // The hours are over when the day would have had a time but for the clock.
  let over = false;
  if (nowMinutes !== null) {
    const close = toM(ctx.settings?.closing_time || '18:00');
    for (let t = Math.ceil(toM(ctx.settings?.opening_time || '09:00') / 15) * 15; !over && t + therapy.duration_minutes <= close; t += 15) over = !!assign(ctx, day, t, therapy, patient.id);
  }
  const closed = centreClosed(ctx.settings, ctx.timeOff, day);
  const why = closed ? `The centre is ${closed}.` : over ? "Today's hours are over." : fewIn(ctx, day, therapy, patient) ?? `No free time for ${patient.name.split(' ')[0]} that day.`;
  if (!next) return { why: `${why} Nothing is free for the rest of their stay.`, actions: [other, { kind: 'change_stay', label: 'Change their stay', patient_id: patient.id }] };
  // 'Tomorrow' only when the sheet is on today (it sends the clock only then); on another day it is a date.
  const tomorrow = nowMinutes !== null && next.date.getTime() - day.getTime() === DAY_MS;
  return { why, actions: [{ kind: 'book_at', label: `Book ${tomorrow ? 'tomorrow' : dayLabel(next.date)} at ${next.start_time}`, date: next.date.toISOString().slice(0, 10), start_time: next.start_time }, other] };
}

/**
 * The therapy list's facts for one patient on one day (#330): when they last had
 * each, and any already booked that day (greyed in the app, a soft rule). The
 * therapy is never preselected.
 */
export async function therapyFacts(dayISO: string, patientId: string, prisma: PrismaClient) {
  const day = new Date(`${dayISO}T00:00:00.000Z`);
  const [therapies, mine] = await Promise.all([
    prisma.therapy.findMany({ where: { is_active: true }, orderBy: { name: 'asc' } }),
    prisma.appointment.findMany({ where: { patient_id: patientId, status: { notIn: ['cancelled', 'no_show'] } }, orderBy: [{ scheduled_date: 'desc' }, { start_time: 'desc' }], select: { therapy_id: true, scheduled_date: true, start_time: true } }),
  ]);
  const repeat = mine.find((a) => a.scheduled_date < day && !therapies.find((t) => t.id === a.therapy_id)?.is_consultation)?.therapy_id;
  return therapies.map((t) => {
    const same = mine.find((a) => a.therapy_id === t.id && a.scheduled_date.getTime() === day.getTime());
    const had = mine.find((a) => a.therapy_id === t.id && a.scheduled_date < day);
    return {
      id: t.id, name: t.name, duration_minutes: t.duration_minutes, is_consultation: t.is_consultation,
      // Booked that day is never 'Same as last time' (#1028): it is said, not offered first.
      taken: !!same, repeat: !same && t.id === repeat,
      fact: same ? `Booked ${same.start_time}` : had ? `had ${dayLabel(had.scheduled_date)}` : undefined,
    };
  });
}

/**
 * Who the booking sheet offers before anyone types (#285 story 5): at most five
 * in house with nothing booked that day, those furthest behind first, and a few
 * that were just booked. Everyone in house comes too, for the search under them.
 */
export async function bookingWho(dayISO: string, prisma: PrismaClient, hour?: string) {
  const day = new Date(`${dayISO}T00:00:00.000Z`);
  const stays = await prisma.patientStay.findMany({ where: { start_date: { lte: day }, end_date: { gte: day } }, include: { Patient: { select: { id: true, name: true } } } });
  const ids = stays.map((s) => s.patient_id);
  const zone = (await prisma.settings.findUnique({ where: { id: 'singleton' } }))?.timezone || 'Asia/Kolkata';
  const today0 = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date())}T00:00:00.000Z`);
  const appts = await prisma.appointment.findMany({
    where: { patient_id: { in: ids }, status: { notIn: ['cancelled', 'no_show'] } },
    orderBy: [{ scheduled_date: 'desc' }, { start_time: 'desc' }],
    select: { patient_id: true, therapy_id: true, scheduled_date: true, created_at: true, Therapy: { select: { name: true, is_consultation: true } } },
  });
  const rows = stays.map((s) => {
    const mine = appts.filter((a) => a.patient_id === s.patient_id);
    // "Last" is never a day still to come, whatever day is on screen; else the soonest one ahead (mine is newest first).
    const had = mine.find((a) => !a.Therapy.is_consultation && a.scheduled_date <= day && a.scheduled_date <= today0);
    const last = had ?? [...mine].reverse().find((a) => !a.Therapy.is_consultation && a.scheduled_date > today0) ?? [...mine].reverse().find((a) => !a.Therapy.is_consultation);
    const today = mine.filter((a) => a.scheduled_date.getTime() === day.getTime());
    const n = Math.round((day.getTime() - s.start_date.getTime()) / DAY_MS) + 1;
    const of = Math.round((s.end_date.getTime() - s.start_date.getTime()) / DAY_MS) + 1;
    return {
      id: s.patient_id, name: s.Patient.name,
      // On a first day the only one may still be ahead: it is "next", not "last" (#395).
      note: `Day ${n} of ${of}${last ? ` · ${had ? 'last' : 'next'}: ${last.Therapy.name.replace(/_/g, ' ')} ${dayLabel(last.scheduled_date)}` : ''}`,
      therapy_id: last?.therapy_id ?? null,
      last: last ? { name: last.Therapy.name, date: last.scheduled_date.toISOString().slice(0, 10) } : null,
      today: today.length,
      done: mine.filter((a) => a.scheduled_date >= s.start_date && a.scheduled_date <= day).length,
      booked_at: today.reduce((m, a) => Math.max(m, a.created_at.getTime()), 0),
    };
  });
  // From a free hour, everyone who can come then; from +, the few furthest behind.
  const offered = hour ? (await freeHours(dayISO, prisma)).find((h) => h.hour === hour)?.patients ?? [] : withNothing(await loadDay(day, prisma), stays);
  const none = rows.filter((r) => offered.includes(r.id)).sort((a, b) => a.done - b.done || a.name.localeCompare(b.name)).slice(0, hour ? undefined : 5);
  const recent = rows.filter((r) => r.today).sort((a, b) => b.booked_at - a.booked_at).slice(0, 3);
  const all = [...rows].sort((a, b) => a.name.localeCompare(b.name));
  return { none, recent, all };
}

type NothingStay = { patient_id: string; start_date: Date; end_date: Date; companion: boolean; group_name: string | null };
/** In house with nothing that day, and expecting something: not leaving, resting, away all day, a companion or on a class. */
function withNothing(ctx: Ctx, stays: NothingStay[]): string[] {
  // Where guests have no treatments of their own, nobody is listed for having nothing booked.
  if (ctx.settings?.own_treatments === false) return [];
  const iso = ctx.day.toISOString().slice(0, 10);
  const booked = new Set(ctx.appointments.map((a) => a.patient_id));
  return stays.filter((s) => {
    const guest = ctx.patients.find((p) => p.id === s.patient_id);
    const leaving = s.end_date.getTime() === ctx.day.getTime() && s.start_date < s.end_date;
    const resting = (guest?.treatment_limits as TreatmentLimits | null | undefined)?.rest_days?.some((r) => r.date === iso);
    return guest && !guest.archived_at && !booked.has(s.patient_id) && !leaving && !s.companion && !resting
      && !offOnDay(ctx.timeOff, 'patient', s.patient_id, ctx.day).some((o) => o.whole) && !onOwnClass(ctx.events as RequiredEventRow[], ctx.day, s);
  }).map((s) => s.patient_id);
}

/**
 * The hours of a day still to come in which a guest with nothing that day could start a treatment, and who (story s11).
 * Free means the guard accepts one of the centre's own therapies then: guest, therapist and room together.
 */
export async function freeHours(dayISO: string, prisma: PrismaClient, at = new Date()): Promise<{ hour: string; patients: string[] }[]> {
  const day = new Date(`${dayISO}T00:00:00.000Z`);
  const ctx = await loadDay(day, prisma);
  const clock = centreClock(ctx.settings?.timezone || 'Asia/Kolkata', at);
  if (dayISO < clock.date || centreClosed(ctx.settings, ctx.timeOff, day)) return [];
  const guests = withNothing(ctx, await prisma.patientStay.findMany({ where: { start_date: { lte: day }, end_date: { gte: day } } }));
  // Shortest first: what fits in a gap is found at once.
  const therapies = ctx.therapies.filter((t) => t.is_active && !t.is_consultation).sort((a, b) => a.duration_minutes - b.duration_minutes);
  const close = toM(ctx.settings?.closing_time || '18:00');
  const from = Math.max(toM(ctx.settings?.opening_time || '09:00'), dayISO === clock.date ? toM(clock.time) : 0);
  // Of the guest, the therapist and the room depend only on the gender, so a full hour is worked out once and not for
  // every guest: with one therapist in it took nine seconds, and the whole centre waited.
  const centre = new Map<string, boolean>();
  const fits = (t: number, x: Ctx['therapies'][number], id: string) => {
    const key = `${t} ${x.id} ${ctx.patients.find((p) => p.id === id)?.gender}`;
    const known = centre.get(key);
    if (known === false) return false;
    const bare: Candidate = { scheduled_date: day, start_time: hm(t), duration_minutes: x.duration_minutes, staff_id: null, co_staff_ids: [], room_id: null, patient_id: id, therapy_id: x.id };
    if (findConflict(bare, ctx)) return false;
    if (known === undefined) centre.set(key, !!assign(ctx, day, t, x, id));
    return centre.get(key)!;
  };
  const out: { hour: string; patients: string[] }[] = [];
  for (let h = Math.floor(from / 60) * 60; h < close; h += 60) {
    const starts = [0, 15, 30, 45].map((m) => h + m).filter((t) => t >= from);
    const patients = guests.filter((id) => starts.some((t) => therapies.some((x) => t + x.duration_minutes <= close && fits(t, x, id))));
    if (patients.length) out.push({ hour: hm(h), patients });
  }
  return out;
}

/**
 * Why a chosen resident and therapy got no time at all, when the reason is the
 * team and not the day: "no free time" would send the admin hunting for another day.
 */
export async function whyNoTime(dayISO: string, pick: { patient_id: string; therapy_id: string }, prisma: PrismaClient): Promise<string | undefined> {
  const ctx = await loadDay(new Date(`${dayISO}T00:00:00.000Z`), prisma);
  const therapy = ctx.therapies.find((t) => t.id === pick.therapy_id);
  const patient = ctx.patients.find((x) => x.id === pick.patient_id);
  if (!therapy || !patient) return undefined;
  const sameGender = therapy.requires_gender_match && ctx.settings?.enforce_gender_match !== false;
  const able = ctx.staff.filter((s) => s.is_active && gives(s, therapy) && (!sameGender || s.gender === patient.gender)).length;
  const needed = therapy.staff_required ?? 1;
  if (able >= needed) return undefined;
  // A consultation is given by a doctor (#460): naming a therapist sent the admin to add the wrong role.
  const who = therapy.is_consultation ? 'a doctor' : `${needed === 1 ? inWords('a therapist') : inWords(`${needed} therapists together`)}${sameGender ? ` of ${patient.name.split(' ')[0]}'s gender` : ''}`;
  return `${therapy.name} needs ${who}, and ${able === 0 ? 'nobody here gives it yet' : `only ${able} here ${able === 1 ? 'gives' : 'give'} it`}. Add one in Staff.`;
}

export type ConsultationSlot = { date: string; start_time: string; duration_minutes: number; therapy_id: string; staff_id: string; staff_name: string; room_id: string; room_name: string };

/**
 * The next free consultation for someone about to arrive (#285 story 4): a
 * doctor and a room, from `fromISO` on, at times the guard accepts. The
 * patient does not exist yet, so nothing of theirs can clash.
 */
/** Why a new resident has no consultation to book, when the cause is the set-up and not a busy doctor. */
export async function whyNoConsultation(prisma: PrismaClient): Promise<string | undefined> {
  const therapy = await prisma.therapy.findFirst({ where: { is_consultation: true } });
  if (!therapy) return 'Add Consultation from the therapy library to book doctor visits.';
  if (!(await prisma.staff.count({ where: { is_active: true, role: 'doctor' } }))) return 'Add a doctor in Staff to book consultations.';
  const rooms = await prisma.therapyRoom.findMany({ where: { is_active: true } });
  if (!rooms.some((r) => therapy.required_amenities.every((a) => r.amenities.includes(a)))) return `No room is set up for consultations. Add a room that has ${therapy.required_amenities.map((a) => a.replace(/_/g, ' ')).join(' and ')}.`;
  return undefined;
}

export async function nextConsultations(fromISO: string, nowMinutes: number | null, prisma: PrismaClient, limit = 5): Promise<ConsultationSlot[]> {
  const therapy = await prisma.therapy.findFirst({ where: { is_consultation: true } });
  if (!therapy) return [];
  // ponytail: a week ahead; a centre with no free doctor for a week can book by hand.
  for (let d = 0; d < 7; d++) {
    const day = new Date(Date.parse(`${fromISO}T00:00:00.000Z`) + d * DAY_MS);
    const ctx = await loadDay(day, prisma);
    const doctors = ctx.staff.filter((s) => s.is_active && s.role === 'doctor');
    const rooms = ctx.rooms.filter((r) => r.is_active);
    const open = toM(ctx.settings?.opening_time || '09:00');
    const close = toM(ctx.settings?.closing_time || '18:00');
    const out: ConsultationSlot[] = [];
    for (let t = Math.ceil(Math.max(open, d === 0 ? nowMinutes ?? open : open) / 15) * 15; t + therapy.duration_minutes <= close && out.length < limit; t += 15) {
      const fit = doctors.flatMap((s) => rooms.map((r) => ({ s, r }))).find(({ s, r }) =>
        works(s.weekly_schedule, day, t, therapy.duration_minutes) && works(r.weekly_schedule, day, t, therapy.duration_minutes)
        && !findConflict({ scheduled_date: day, start_time: hm(t), duration_minutes: therapy.duration_minutes, staff_id: s.id, co_staff_ids: [], room_id: r.id, patient_id: '', therapy_id: therapy.id }, ctx));
      if (fit) out.push({ date: day.toISOString().slice(0, 10), start_time: hm(t), duration_minutes: therapy.duration_minutes, therapy_id: therapy.id, staff_id: fit.s.id, staff_name: fit.s.name, room_id: fit.r.id, room_name: fit.r.name });
    }
    if (out.length) return out;
  }
  return [];
}

/* ------------------------------ Story 14: plan next week (#354) ------------------------------ */

export type WeekSession = { date: string; start_time: string; duration_minutes: number; staff_id: string; co_staff_ids: string[]; room_id: string };
type NamedDay = { date: string; why: string };
type Review = WeekSession & { therapy_id: string; staff_name: string };
export type WeekLine = { from_therapy_id: string; therapy_id: string; therapy_name: string; start_time: string; staff_name: string; sessions: WeekSession[]; missing: NamedDay[]; skipped: NamedDay[]; /** Sessions that gave way from a day with no free time, so the sheet can say so before booking (#1441). */ moved: { from: string; to: string }[] };
export type WeekPlan = {
  from: string; to: string; brief: string | null; lines: WeekLine[];
  /** The first review; `reviews` holds every weekly one of a longer plan (#1428). */
  review: Review | null; review_missing?: string; reviews: Review[]; reviews_missing: (NamedDay & { therapy_id: string })[];
  /** Days left before the leaving day, however long the plan asked for is. */
  days_left: number;
  /** Days inside the plan with no treatments at all: the centre closed, a rest day, the patient away. */
  days_off: NamedDay[];
  /** They saw a doctor in the week before, so weekly reviews can follow. */
  consulted: boolean;
  /** Why a first plan does not start on the day of a consultation still ahead (#1461). */
  starts_why?: string;
  /** Treatments already booked in these days, so a standard plan over them can say what stays (#1428). */
  booked: { therapy_name: string; count: number }[];
  /** Therapies the doctor ruled out for this patient. */
  not_for: { therapy_id: string; why?: string }[];
};

const isoOf = (d: Date) => d.toISOString().slice(0, 10);
const shift = (iso: string, n: number) => isoOf(new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS));

/** The longest plan booked in one go (#1428). */
export const LONGEST_PLAN = 28;

/**
 * A course runs on days in a row (#1428): `n` of the `load.length` days as one block, on
 * the stretch with the least on it, the earliest on a tie, so two therapies of 7 in 14
 * days follow each other. `load` is how much each day already holds, and is added to.
 * Exported for its test.
 */
export function block(n: number, load: number[]): number[] {
  const size = Math.min(n, load.length);
  let start = 0; let least = Infinity;
  for (let o = 0; o + size <= load.length; o++) {
    const sum = load.slice(o, o + size).reduce((m, x) => m + x, 0);
    if (sum < least) { least = sum; start = o; }
  }
  return Array.from({ length: size }, (_, i) => { load[start + i]++; return start + i; });
}

/**
 * The plan from the review day: this week's therapies (the seven days up to the
 * review) repeated on the same weekdays, each at its time and with its therapist
 * where the guard allows, else the nearest free time. It covers the next seven
 * days, or with `days` up to 28 (#1428), never past the day before leaving; a
 * review stays every seventh day. `swaps` replaces a line's therapy; `only` keeps
 * just the ticked lines; `fresh` leaves this week out, for a standard plan that takes
 * its place mid-stay. Proposing and booking both call this, so the sheet never
 * shows what Book all would refuse.
 */
export async function planNextWeek(patientId: string, reviewISO: string, prisma: PrismaClient, opts: { swaps?: Record<string, string>; only?: string[]; review?: boolean; sessions?: Record<string, number>; days?: number; fresh?: boolean } = {}): Promise<WeekPlan | null> {
  const review = new Date(`${reviewISO}T00:00:00.000Z`);
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) return null;
  const length = Math.min(opts.days ?? 7, LONGEST_PLAN);
  // Read from the day before arriving, for a centre with no consultation to start from, the plan is that stay's.
  const stay = await prisma.patientStay.findFirst({ where: { patient_id: patientId, start_date: { lte: new Date(`${shift(reviewISO, 1)}T00:00:00.000Z`) }, end_date: { gte: review } }, orderBy: { start_date: 'asc' } });
  // The leaving day is left empty: patients go in the morning, and the card already marks it.
  const last = stay ? shift(isoOf(stay.end_date), -1) : reviewISO;
  let to = shift(reviewISO, length) < last ? shift(reviewISO, length) : last;
  const past = await prisma.appointment.findMany({
    where: { patient_id: patientId, scheduled_date: { gte: new Date(`${shift(reviewISO, -6)}T00:00:00.000Z`), lte: review }, ...HAPPENING },
    include: { Therapy: true }, orderBy: [{ scheduled_date: 'asc' }, { start_time: 'asc' }],
  });
  // Read once for the whole plan: the day's own bookings are the only thing that differs, and 28 separate reads of everything did not.
  const base = await loadDay(review, prisma);
  // The guard looks up one patient, thousands of times over.
  base.patients = base.patients.filter((p) => p.id === patientId);
  const { therapies, settings } = base;
  const nameOfStaff = (id: string, co: string[]) => [id, ...co].map((x) => base.staff.find((s) => s.id === x)?.name).filter(Boolean).join(' and ');
  // Never a day already gone: a review planned late fills only what is left of the week.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: settings?.timezone || 'Asia/Kolkata' }).format(new Date());
  let first = shift(reviewISO, 1) > today ? shift(reviewISO, 1) : today;
  // A first plan read from a consultation still ahead starts that day, after the doctor (#1461): nothing is repeated, so nothing waits for the week to end.
  let after = 0;
  let starts_why: string | undefined;
  if (reviewISO > today && past.every((a) => a.Therapy?.is_consultation)
    && !(await prisma.appointment.count({ where: { patient_id: patientId, scheduled_date: { gt: review }, ...HAPPENING, Therapy: { is_consultation: false } } }))) {
    const seen = past.filter((a) => isoOf(a.scheduled_date) === reviewISO);
    const ends = Math.max(0, ...seen.map((a) => toM(a.start_time) + a.duration_minutes));
    const shortest = Math.min(...therapies.filter((t) => !t.is_consultation && t.is_active !== false).map((t) => t.duration_minutes));
    if (ends && ends + shortest <= toM(settings?.closing_time || '18:00')) {
      first = reviewISO; after = ends;
      // The same number of days, begun one sooner.
      if (to === shift(reviewISO, length)) to = shift(reviewISO, length - 1);
    }
    else if (ends) starts_why = `Starts ${dayLabel(new Date(Date.parse(first)))}: nothing fits after the consultation on ${dayLabel(review)}.`;
  }
  const booked = await prisma.appointment.findMany({ where: { scheduled_date: { gte: new Date(`${first}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) }, ...HAPPENING } });
  const limits = patient.treatment_limits as TreatmentLimits | null;
  const days = new Map<string, Ctx & { off: string | null }>();
  for (let d = first; d <= to; d = shift(d, 1)) {
    const day = new Date(`${d}T00:00:00.000Z`);
    const shut = centreClosed(settings, base.timeOff, day);
    const rest = limits?.rest_days?.find((r) => r.date === d);
    const away = offOnDay(base.timeOff, 'patient', patientId, day).find((b) => b.whole);
    const off = shut ? `The centre is ${shut}` : rest ? `A rest day${rest.why ? `: ${rest.why}` : ''}` : away?.label === NO_TREATMENTS ? NO_TREATMENTS : away ? `Away (${away.label})` : null;
    days.set(d, { ...base, day, appointments: booked.filter((a) => isoOf(a.scheduled_date) === d), off });
  }
  // A line per therapy, as last given; its days are this week's weekdays, week after week.
  const byTherapy = new Map<string, { last: (typeof past)[number]; dates: Set<string> }>();
  // Snehapana prepares for the stay's purification (#375): never proposed on or after its day.
  const once = await prisma.appointment.findMany({ where: { patient_id: patientId, ...HAPPENING, Therapy: { once_per_course: true }, ...(stay ? { scheduled_date: { gte: stay.start_date, lte: stay.end_date } } : {}) }, orderBy: { scheduled_date: 'asc' }, include: { Therapy: true } });
  const purge = once.find((a) => a.Therapy.is_purification);
  const purgeISO = purge ? isoOf(purge.scheduled_date) : null;
  const weekly = (a: (typeof past)[number], from: string) => {
    // A consultation is the review line below; a once-a-course therapy is not repeated (#365).
    if (a.Therapy?.is_consultation || a.Therapy?.once_per_course) return;
    for (let d = from; d <= to || d === from; d = shift(d, 7)) {
      if (a.Therapy?.before_purification && purgeISO && d >= purgeISO) return;
      const e = byTherapy.get(a.therapy_id) || { last: a, dates: new Set<string>() };
      e.last = a; e.dates.add(d);
      byTherapy.set(a.therapy_id, e);
    }
  };
  for (const a of past) weekly(a, shift(isoOf(a.scheduled_date), 7));
  // Already booked in the coming week (a first week from + Book, #1069): shown as booked, so the sheet never offers the same days again.
  const ahead = await prisma.appointment.findMany({
    where: { patient_id: patientId, scheduled_date: { gt: review, lte: new Date(`${to}T00:00:00.000Z`) }, ...HAPPENING, Therapy: { is_consultation: false } },
    include: { Therapy: true }, orderBy: [{ scheduled_date: 'asc' }, { start_time: 'asc' }],
  });
  const repeated = new Set(byTherapy.keys());
  for (const a of ahead) {
    if (repeated.has(a.therapy_id)) continue;
    // A longer plan carries that first week on (#1428).
    if (length > 7 && isoOf(a.scheduled_date) <= shift(reviewISO, 7)) weekly(a, isoOf(a.scheduled_date));
    const e = byTherapy.get(a.therapy_id) || { last: a, dates: new Set<string>() };
    e.dates.add(isoOf(a.scheduled_date));
    byTherapy.set(a.therapy_id, e);
  }
  // A standard plan instead of this week: its counts decide, not this week's weekdays. What is booked already stays booked.
  if (opts.fresh) byTherapy.clear();
  const consult = [...past].reverse().find((a) => a.Therapy?.is_consultation);
  type Pref = { staff_id: string | null; room_id: string | null };
  type Building = WeekLine & { _pref: Pref; _dates: string[]; /** Placed by a count, so a day can give way to another. */ _moves?: boolean };
  const lines: Building[] = [...byTherapy.entries()]
    .filter(([id]) => !opts.only || opts.only.includes(id))
    .map(([id, e]) => {
      const t = therapies.find((x) => x.id === (opts.swaps?.[id] || id))!;
      return { from_therapy_id: id, therapy_id: t.id, therapy_name: t.name, start_time: e.last.start_time, staff_name: '', sessions: [], missing: [], skipped: [], moved: [], _pref: { staff_id: e.last.staff_id, room_id: e.last.room_id }, _dates: [...e.dates].filter((d) => d >= first && d <= to) };
    });
  // A therapy ticked that this week never had (a patient's first days, #611): every open day, from the centre's opening time, or as many in a row as its count (#984). Closed and rest days only shift a block.
  const all = [...days.keys()];
  const open = all.filter((d) => !days.get(d)!.off);
  const starting = [...new Set(opts.only || [])].filter((id) => !byTherapy.has(id)).map((id) => ({ id, t: therapies.find((t) => t.id === (opts.swaps?.[id] || id) && !t.is_consultation)! })).filter((x) => x.t)
    .map((x) => ({ ...x, n: Math.min(opts.sessions?.[x.id] ?? all.length, all.length) }));
  // A preparation runs from the first day and its purification follows it, once (#365, #375): neither waits for the emptiest days.
  const prep = Math.max(0, ...starting.filter((x) => x.t.before_purification).map((x) => x.n));
  const load = open.map(() => 0);
  for (const { id, t, n } of starting) {
    // One they already have keeps its hour, therapist and room.
    const usual = [...past].reverse().find((a) => a.therapy_id === t.id);
    const l: Building = { from_therapy_id: id, therapy_id: t.id, therapy_name: t.name, start_time: usual?.start_time ?? settings?.opening_time ?? '09:00', staff_name: '', sessions: [], missing: [], skipped: [], moved: [], _pref: { staff_id: usual?.staff_id ?? null, room_id: usual?.room_id ?? null }, _dates: [] };
    const had = once.find((a) => a.therapy_id === t.id);
    if (t.once_per_course && had) l.missing.push({ date: open[0] ?? first, why: `Given once a stay, and theirs is on ${dayLabel(had.scheduled_date)}` });
    else if (t.once_per_course) l._dates = open.length ? [open[Math.min(t.is_purification ? prep : 0, open.length - 1)]] : [];
    else if (t.before_purification) l._dates = open.filter((d) => !purgeISO || d < purgeISO).slice(0, n);
    else {
      l._moves = true;
      l._dates = open.length ? block(n, load).map((i) => open[i]) : [];
      // Asked for on more days than are open: the closed ones are named, never dropped in silence.
      if (n > open.length) l.skipped = all.flatMap((d) => (days.get(d)!.off ? [{ date: d, why: days.get(d)!.off! }] : []));
    }
    lines.push(l);
  }
  lines.sort((a, b) => a.start_time.localeCompare(b.start_time));
  const reviews: Review[] = [];
  const reviewsMissing: WeekPlan['reviews_missing'] = [];
  const reviewDates = opts.review !== false && consult ? [7, 14, 21, 28].filter((n) => n <= length).map((n) => shift(reviewISO, n)) : [];
  const opens = toM(settings?.opening_time || '09:00');
  const close = toM(settings?.closing_time || '18:00');
  const sessionOn = (date: string, a: Suggestion): WeekSession => ({ date, start_time: a.start_time, duration_minutes: a.duration_minutes, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id });
  const place = (d: string, therapyId: string, at: string, pref: Pref) => {
    const ctx = days.get(d)!;
    const day = ctx.day;
    const therapy = therapies.find((x) => x.id === therapyId)!;
    const t0 = toM(at);
    // The usual time first, then outward a quarter hour at a time.
    for (let k = 0; k <= (close - opens) / 15; k++) for (const t of k ? [t0 + 15 * k, t0 - 15 * k] : [t0]) {
      if (t < opens || (d === reviewISO && t < after) || t + therapy.duration_minutes > close) continue;
      const a = assign(ctx, day, t, therapy, patientId, { staff_id: pref.staff_id || undefined, room_id: pref.room_id || undefined });
      if (!a) continue;
      ctx.appointments.push({ id: `new-${ctx.appointments.length}`, patient_id: patientId, therapy_id: therapy.id, scheduled_date: day, start_time: a.start_time, duration_minutes: a.duration_minutes, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, status: 'confirmed' } as (typeof ctx.appointments)[number]);
      return a;
    }
    return null;
  };
  // Day by day, each placement added to the day before the next is tried, so two lines never take the same minute.
  for (const [d, ctx] of days) {
    const day = ctx.day;
    if (reviewDates.includes(d) && !ctx.appointments.some((a) => a.patient_id === patientId && a.therapy_id === consult!.therapy_id)) {
      const shut = centreClosed(settings, base.timeOff, day);
      const a = shut ? null : place(d, consult!.therapy_id, consult!.start_time, consult!);
      if (a) reviews.push({ date: d, therapy_id: a.therapy_id, start_time: a.start_time, duration_minutes: a.duration_minutes, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, staff_name: a.staff_name });
      else reviewsMissing.push({ date: d, therapy_id: consult!.therapy_id, why: shut ? `The centre is ${shut}` : 'No doctor is free that day' });
    }
    for (const l of lines) {
      if (!l._dates.includes(d)) continue;
      // Already booked that day (planned by hand, or by an earlier Book all): left as it is.
      if (ctx.appointments.some((a) => a.patient_id === patientId && a.therapy_id === l.therapy_id)) continue;
      // A closed or rest day is skipped and named, never a reason to switch the whole line off (#1070).
      if (ctx.off) { l.skipped.push({ date: d, why: ctx.off }); continue; }
      const a = place(d, l.therapy_id, l.start_time, l._pref);
      if (a) l.sessions.push(sessionOn(d, a));
      else {
        const ruledOut = limits?.not_for?.find((n) => n.therapy_id === l.therapy_id);
        l.missing.push({ date: d, why: ruledOut ? inWords(`Not for this patient${ruledOut.why ? `: ${ruledOut.why}` : ''}`) : fewIn(ctx, day, therapies.find((x) => x.id === l.therapy_id)!, patient)?.replace(/\.$/, '') ?? inWords('No therapist or room is free that day') });
      }
    }
  }
  // A count is a number of days, not which ones: a day with no free time gives way to another, the emptiest and then the nearest, never a fourth in a day (#1428).
  const mine = (d: string) => days.get(d)!.appointments.filter((a) => a.patient_id === patientId && !therapies.find((t) => t.id === a.therapy_id)?.is_consultation);
  const apart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b));
  for (const l of lines.filter((x) => x._moves)) l.missing = l.missing.filter((m) => {
    const others = open.filter((d) => mine(d).length <= 2 && !mine(d).some((a) => a.therapy_id === l.therapy_id)).sort((a, b) => mine(a).length - mine(b).length || apart(a, m.date) - apart(b, m.date));
    for (const d of others) {
      const a = place(d, l.therapy_id, l.start_time, l._pref);
      if (a) { l.sessions.push(sessionOn(d, a)); l.sessions.sort((x, y) => x.date.localeCompare(y.date)); l.moved.push({ from: m.date, to: d }); return false; }
    }
    return true;
  });
  return {
    from: first, to, starts_why, brief: patient.doctor_plan ?? null,
    review: reviews.find((r) => r.date === reviewDates[0]) ?? null, review_missing: reviewsMissing.find((r) => r.date === reviewDates[0])?.why, reviews, reviews_missing: reviewsMissing,
    days_left: Math.max(0, Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS) + 1),
    days_off: [...days].flatMap(([date, c]) => (c.off ? [{ date, why: c.off }] : [])), not_for: limits?.not_for ?? [], booked: [...new Set(ahead.map((a) => a.Therapy.name))].map((therapy_name) => ({ therapy_name, count: ahead.filter((a) => a.Therapy.name === therapy_name).length })), consulted: !!consult || settings?.doctor_sees_guests === false,
    lines: lines.map(({ _pref, _dates, _moves, ...l }) => ({ ...l, start_time: l.sessions[0]?.start_time || l.start_time, staff_name: l.sessions[0] ? nameOfStaff(l.sessions[0].staff_id, l.sessions[0].co_staff_ids) : nameOfStaff(_pref.staff_id || '', []) })),
  };
}
