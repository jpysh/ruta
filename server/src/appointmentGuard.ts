/**
 * Whether one appointment can sit where it is being put.
 *
 * The booking path has checked this for a long time; editing one did not. The
 * dialog checked in the browser and `PUT /appointments/:id` took whatever it
 * was sent, so any rule could be walked around by dragging a treatment. This is
 * that check, on the server, where it cannot be skipped.
 */
import { PrismaClient, type Prisma } from '@prisma/client';
import { loadEvents } from './programme.js';
import { centreClock, centreClosed, hoursOn, offOnDay, overlaps, roomEventBusy, staffEventBusy, teamOf, toMinutes, type EventRow, NO_TREATMENTS } from './availability.js';
import { inWords } from './words.js';

export type Conflict = { reason: string; message: string; details?: Record<string, unknown> };

export type Candidate = {
  id?: string;
  scheduled_date: Date;
  start_time: string;
  duration_minutes: number;
  staff_id: string | null;
  co_staff_ids?: string[];
  room_id: string | null;
  patient_id: string;
  therapy_id?: string;
};


const minutesToTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;


/**
 * The treatments that take a therapist, a room and the resident's time: not
 * cancelled, and not a no-show, whose slot is free again (#136, #161). Every
 * read that decides who is busy uses this, so the guard, the planner and the
 * scheduler cannot disagree about a cancelled slot.
 */
export const HAPPENING: Prisma.AppointmentWhereInput = { status: { notIn: ['cancelled', 'no_show'] } };

/** Everything a day's worth of checks needs, read once. */
export async function loadDay(day: Date, prisma: PrismaClient) {
  const [appointments, timeOff, events, staff, rooms, settings, patients, therapies] = await Promise.all([
    prisma.appointment.findMany({ where: { scheduled_date: day, ...HAPPENING } }),
    prisma.timeOff.findMany(),
    loadEvents(prisma, day, day) as Promise<EventRow[]>,
    prisma.staff.findMany(),
    prisma.therapyRoom.findMany(),
    prisma.settings.findUnique({ where: { id: 'singleton' } }),
    prisma.patient.findMany(),
    prisma.therapy.findMany(),
  ]);
  return { day, appointments, timeOff, events, staff, rooms, settings, patients, therapies };
}

export type DayContext = Awaited<ReturnType<typeof loadDay>>;
export type TreatmentLimits = { rest_days?: { date: string; why?: string }[]; not_for?: { therapy_id: string; why?: string }[] };

export function findConflict(c: Candidate, ctx: DayContext): Conflict | null {
  const start = toMinutes(c.start_time);
  const end = start + c.duration_minutes;
  const others = ctx.appointments.filter((a) => a.id !== c.id);
  const hits = (a: { start_time: string; duration_minutes: number }) =>
    overlaps(toMinutes(a.start_time), toMinutes(a.start_time) + a.duration_minutes, start, end);

  const closed = centreClosed(ctx.settings, ctx.timeOff, c.scheduled_date);
  if (closed) return { reason: 'CENTER_HOLIDAY', message: `The centre is ${closed}.` };
  // Shortened hours left treatments after closing and nothing said so (#1297): the centre's hours are a rule, like a therapist's.
  const [open, close] = [ctx.settings?.opening_time, ctx.settings?.closing_time];
  if (open && close && (start < toMinutes(open) || end > toMinutes(close))) return { reason: 'CENTRE_HOURS', message: `The centre is open ${open} to ${close}.` };

  // What the doctor ruled out for this guest (#1254): a day with no treatments (Vamana) and a therapy not for them.
  // A consultation is never ruled out: the doctor still sees them.
  const guest = ctx.patients.find((p) => p.id === c.patient_id);
  const limits = guest?.treatment_limits as TreatmentLimits | null | undefined;
  if (limits && !ctx.therapies.find((t) => t.id === c.therapy_id)?.is_consultation) {
    const who = (guest!.name || 'They').split(' ')[0];
    const rest = limits.rest_days?.find((r) => r.date === c.scheduled_date.toISOString().slice(0, 10));
    if (rest) return { reason: 'PATIENT_REST_DAY', message: `${who} has no treatments on this day${rest.why ? `: ${rest.why}` : ''}.` };
    const not = limits.not_for?.find((n) => n.therapy_id === c.therapy_id);
    if (not) return { reason: 'NOT_FOR_PATIENT', message: `${ctx.therapies.find((t) => t.id === c.therapy_id)?.name ?? 'This therapy'} is not for ${who}${not.why ? `: ${not.why}` : ''}.` };
  }

  // Everyone on the treatment is checked, lead or not: a co-therapist is in the
  // room, and cannot be anywhere else.
  const team = teamOf(c);
  for (const staffId of team) {
    const name = ctx.staff.find((s) => s.id === staffId)?.name || inWords('That therapist');

    const clash = others.find((a) => teamOf(a).includes(staffId) && hits(a));
    if (clash) {
      return { reason: 'STAFF_BUSY', message: `${name} already has a treatment at ${clash.start_time}.`, details: { start_time: clash.start_time, staff_id: staffId } };
    }

    const off = offOnDay(ctx.timeOff, 'staff', staffId, ctx.day).find((b) => overlaps(b.s, b.e, start, end));
    if (off) {
      const when = off.whole ? 'on this day' : `from ${minutesToTime(off.s)} to ${minutesToTime(off.e)}`;
      return { reason: 'STAFF_OFF', message: `${name} is not in ${when} (${off.label}).`, details: { staff_id: staffId } };
    }

    const hours = hoursOn(ctx.staff.find((s) => s.id === staffId)?.weekly_schedule, ctx.day);
    if (hours === null || (hours && (start < hours.s || end > hours.e))) {
      const when = hours ? `works ${minutesToTime(hours.s)} to ${minutesToTime(hours.e)}` : `does not work on ${ctx.day.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })}s`;
      return { reason: 'STAFF_OFF', message: `${name} ${when}.`, details: { staff_id: staffId } };
    }

    const inEvent = staffEventBusy(ctx.events, staffId, ctx.day).find((b) => overlaps(b.s, b.e, start, end));
    if (inEvent) {
      return {
        reason: 'STAFF_IN_EVENT',
        message: `${name} is running ${inEvent.label} from ${minutesToTime(inEvent.s)} to ${minutesToTime(inEvent.e)}.`,
        details: { staff_id: staffId, activity_name: inEvent.label, event_start: minutesToTime(inEvent.s), event_end: minutesToTime(inEvent.e) },
      };
    }
  }

  if (c.room_id) {
    const clash = others.find((a) => a.room_id === c.room_id && hits(a));
    if (clash) {
      const room = ctx.rooms.find((r) => r.id === c.room_id);
      return { reason: 'ROOM_BUSY', message: `${room?.name || 'That room'} is in use at ${clash.start_time}.`, details: { start_time: clash.start_time } };
    }
    const event = roomEventBusy(ctx.events, c.room_id, ctx.day).find((b) => overlaps(b.s, b.e, start, end));
    if (event) {
      const room = ctx.rooms.find((r) => r.id === c.room_id);
      return { reason: 'ROOM_BUSY', message: `${room?.name || 'That room'} has ${event.label} from ${minutesToTime(event.s)} to ${minutesToTime(event.e)}.`, details: { start_time: minutesToTime(event.s) } };
    }
    const off = offOnDay(ctx.timeOff, 'room', c.room_id, ctx.day).find((b) => overlaps(b.s, b.e, start, end));
    if (off) {
      const room = ctx.rooms.find((r) => r.id === c.room_id);
      const when = off.whole ? 'on this day' : `from ${minutesToTime(off.s)} to ${minutesToTime(off.e)}`;
      return { reason: 'ROOM_OFF', message: `${room?.name || 'That room'} is out of use ${when} (${off.label}).`, details: { room_id: c.room_id } };
    }
  }

  const therapy = c.therapy_id ? ctx.therapies.find((t) => t.id === c.therapy_id) : undefined;
  const patient = ctx.patients.find((p) => p.id === c.patient_id);

  // Marked off on their own screens (#670): until now only the auto-booker read
  // these, so a treatment added by hand landed on the guest's day trip unnoticed.
  const whenOff = (b: { whole: boolean; s: number; e: number }) => (b.whole ? 'on this day' : `from ${minutesToTime(b.s)} to ${minutesToTime(b.e)}`);
  const therapyOff = c.therapy_id ? offOnDay(ctx.timeOff, 'therapy', c.therapy_id, ctx.day).find((b) => overlaps(b.s, b.e, start, end)) : undefined;
  if (therapyOff) {
    return { reason: 'THERAPY_OFF', message: `${therapy?.name || 'That therapy'} is not given ${whenOff(therapyOff)} (${therapyOff.label}).`, details: { therapy_id: c.therapy_id } };
  }
  const patientOff = offOnDay(ctx.timeOff, 'patient', c.patient_id, ctx.day).find((b) => overlaps(b.s, b.e, start, end));
  if (patientOff && !(patientOff.label === NO_TREATMENTS && therapy?.is_consultation)) {
    return { reason: 'PATIENT_OFF', message: `${patient?.name || inWords('The patient')} has no treatments ${whenOff(patientOff)} (${patientOff.label}).`, details: { patient_id: c.patient_id } };
  }

  // A therapy that needs a therapist of the resident's own gender, where the
  // centre has left that rule switched on. The scheduler has always avoided
  // proposing these; nothing refused one that arrived another way.
  if (therapy?.requires_gender_match && ctx.settings?.enforce_gender_match !== false) {
    const s = ctx.staff.find((x) => team.includes(x.id) && patient && x.gender !== patient.gender);
    if (s) {
      return {
        reason: 'GENDER_MISMATCH',
        message: inWords(`${therapy.name} is given by therapists of the patient's own gender, and ${s.name} is not.`),
        details: { staff_id: s.id },
      };
    }
  }

  // A treatment short of hands does not happen. No one at all is a different
  // problem (Verify's "no therapist"), so that is left to it.
  const needed = therapy?.staff_required ?? 1;
  if (team.length > 0 && team.length < needed) {
    return {
      reason: 'STAFF_SHORT',
      message: inWords(`${therapy!.name} needs ${needed} therapists together${therapy!.requires_gender_match && patient && ctx.settings?.enforce_gender_match !== false ? ` (${patient.gender === 'female' ? 'women' : patient.gender === 'male' ? 'men' : `of ${patient.name.split(' ')[0]}'s gender`})` : ''}, and only ${ctx.staff.filter((x) => team.includes(x.id)).map((x) => x.name).join(' and ') || team.length} ${team.length === 1 ? 'is' : 'are'} on it. Choose another therapist as well.`),
      details: { needed, has: team.length },
    };
  }

  // The room has to have what the treatment is done with. A Pizhichil without a
  // droni is not an awkward booking, it is one that cannot happen.
  if (therapy && c.room_id) {
    const room = ctx.rooms.find((r) => r.id === c.room_id);
    const missing = (therapy.required_amenities || []).filter((a) => !(room?.amenities || []).includes(a));
    if (room && missing.length > 0) {
      return {
        reason: 'AMENITIES_MISSING',
        message: `${room.name} has no ${missing.map((a) => a.replace(/_/g, ' ')).join(' or ')}, which ${therapy.name} needs.`,
        details: { missing },
      };
    }
  }

  const patientClash = others.find((a) => a.patient_id === c.patient_id && hits(a));
  if (patientClash) {
    return { reason: 'PATIENT_BUSY', message: inWords(`This patient already has a treatment at ${patientClash.start_time}.`), details: { start_time: patientClash.start_time } };
  }

  return null;
}

/**
 * The nearest start time on the same day where the therapist, the room and the
 * resident are all free. A refusal with nothing to do next is a dead end, and
 * at 8am the admin needs the answer rather than the diagnosis.
 */
export function nearestFreeTime(c: Candidate, ctx: DayContext): string | null {
  const open = toMinutes(ctx.settings?.opening_time || '09:00');
  const close = toMinutes(ctx.settings?.closing_time || '18:00');
  for (let t = open; t + c.duration_minutes <= close; t += 30) {
    const at = minutesToTime(t);
    if (at === c.start_time) continue;
    if (!findConflict({ ...c, start_time: at }, ctx)) return at;
  }
  return null;
}

/**
 * Each therapist's day as the guard sees it: on leave, or the times they are
 * tied up running an event or giving a treatment. The schedule's "who is free
 * at 11:00" reads this, so it can never call someone free whom a booking
 * would refuse.
 */
export function staffDay(ctx: DayContext) {
  return ctx.staff.filter((s) => s.is_active).map((s) => {
    const offs = offOnDay(ctx.timeOff, 'staff', s.id, ctx.day);
    const hours = hoursOn(s.weekly_schedule, ctx.day);
    // Time off over all their hours is the whole day, whatever hours it was given (#704).
    const [hs, he] = hours ? [hours.s, hours.e] : [toMinutes(ctx.settings?.opening_time || '09:00'), toMinutes(ctx.settings?.closing_time || '18:00')];
    const off = hours === null ? { label: 'Day off' } : offs.find((b) => b.whole || (b.s <= hs && b.e >= he));
    const busy = [
      ...(hours ? [{ s: 0, e: hours.s, label: 'not working' }, { s: hours.e, e: 24 * 60, label: 'not working' }].filter((b) => b.e > b.s) : []),
      ...offs.filter((b) => !b.whole).map(({ s: from, e, label }) => ({ s: from, e, label })),
      ...staffEventBusy(ctx.events, s.id, ctx.day),
      ...ctx.appointments.filter((a) => teamOf(a).includes(s.id))
        .map((a) => ({ s: toMinutes(a.start_time), e: toMinutes(a.start_time) + a.duration_minutes, label: 'treatment' })),
    ].sort((a, b) => a.s - b.s);
    return { staff_id: s.id, off: off ? off.label : null, busy };
  });
}

/**
 * What the screen offers next to a refusal or a warning (#330). The server
 * decides which; the screen only knows how to carry each kind out. A refusal
 * with no way forward is a dead end.
 */
export type Action = {
  kind: 'book_at' | 'set_date' | 'other_therapy' | 'add_staff' | 'add_room' | 'allow_any_gender' | 'allow_fewer' | 'change_stay' | 'book_anyway' | 'open_existing';
  label: string;
  /** open_existing: the treatment already booked, opened instead of a second one (#1130). */
  appointment_id?: string;
  date?: string;
  start_time?: string;
  gender?: string;
  /** add_room: what the new room is ticked with, the therapy's own needs (#544). */
  amenities?: string[];
  therapy_id?: string;
  patient_id?: string;
  /** allow_fewer: the therapists the therapy will need from now on. */
  count?: number;
};

export type Soft = { reason: 'DAY_FULL' | 'SAME_THERAPY' | 'ONCE_PER_COURSE' | 'AFTER_PURIFICATION' | 'BEFORE_CONSULTATION'; message: string; actions: Action[] };

export const DEFAULT_MAX_PER_DAY = 4;

/**
 * Soft rules: a day with the resident's limit already reached, and the same
 * therapy twice in a day. Asked, never refused: the admin may know better, so
 * the booking goes through with `confirm`. A multi-day course books one a day
 * through another route and is never asked.
 */
export function softWarnings(c: { id?: string; patient_id: string; therapy_id?: string }, ctx: DayContext): Soft[] {
  const mine = ctx.appointments.filter((a) => a.patient_id === c.patient_id && a.id !== c.id);
  const first = (ctx.patients.find((p) => p.id === c.patient_id)?.name || 'They').split(' ')[0];
  const anyway: Action = { kind: 'book_anyway', label: 'Book anyway' };
  const out: Soft[] = [];
  const max = ctx.settings?.max_treatments_per_day ?? DEFAULT_MAX_PER_DAY;
  if (mine.length >= max) out.push({ reason: 'DAY_FULL', message: `${first} already has ${mine.length} treatments that day.`, actions: [anyway] });
  const twin = c.therapy_id ? mine.find((a) => a.therapy_id === c.therapy_id) : undefined;
  if (twin) {
    const name = ctx.therapies.find((t) => t.id === c.therapy_id)?.name.replace(/_/g, ' ') || 'that treatment';
    // Who they already see, so the admin can tell a slip from a second visit on purpose (#1077).
    const by = ctx.staff.find((x) => x.id === twin.staff_id)?.name;
    out.push({ reason: 'SAME_THERAPY', message: `${first} already has ${name} at ${twin.start_time}${by ? ` with ${by}` : ''}.`, actions: [{ kind: 'open_existing', label: 'Open the existing one', appointment_id: twin.id }, anyway] });
  }
  return out;
}

/**
 * A therapy given once a course (Vamana, Virechana) already in this stay (#365):
 * asked, never refused, as the other soft rules are. A day visitor has no stay
 * and is never asked.
 */
/**
 * A treatment before the stay's first consultation (#1241): a note, never a refusal and never asked about.
 * Routine treatments often need no consultation, and a guest may ask while the doctor is away.
 */
export async function beforeConsultation(c: { patient_id: string; therapy_id?: string; scheduled_date: Date; start_time?: string }, prisma: PrismaClient): Promise<Soft | null> {
  const therapy = c.therapy_id ? await prisma.therapy.findUnique({ where: { id: c.therapy_id } }) : null;
  if (!therapy || therapy.is_consultation) return null;
  const stay = await prisma.patientStay.findFirst({ where: { patient_id: c.patient_id, start_date: { lte: c.scheduled_date }, end_date: { gte: c.scheduled_date } } });
  if (!stay) return null;
  const first = await prisma.appointment.findFirst({ where: { patient_id: c.patient_id, Therapy: { is_consultation: true }, scheduled_date: { gte: stay.start_date, lte: stay.end_date }, ...HAPPENING }, orderBy: [{ scheduled_date: 'asc' }, { start_time: 'asc' }] });
  const when = (d: Date, t: string) => `${d.toISOString().slice(0, 10)} ${t}`;
  if (!first || when(first.scheduled_date, first.start_time) <= when(c.scheduled_date, c.start_time ?? '23:59')) return null;
  const day = first.scheduled_date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return { reason: 'BEFORE_CONSULTATION', message: `This is before their first consultation (${day} at ${first.start_time}).`, actions: [] };
}

export async function oncePerCourse(c: { id?: string; patient_id: string; therapy_id?: string; scheduled_date: Date }, prisma: PrismaClient): Promise<Soft | null> {
  if (!c.therapy_id) return null;
  const therapy = await prisma.therapy.findUnique({ where: { id: c.therapy_id } });
  if (!therapy?.once_per_course && !therapy?.before_purification) return null;
  const stay = await prisma.patientStay.findFirst({ where: { patient_id: c.patient_id, start_date: { lte: c.scheduled_date }, end_date: { gte: c.scheduled_date } } });
  if (!stay) return null;
  const dayOf = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  // A preparation (Snehapana) booked on or after the stay's purification is out of
  // clinical order (#419), the same rule Plan next week already follows (#375).
  if (!therapy.once_per_course) {
    const purge = await prisma.appointment.findFirst({
      where: { patient_id: c.patient_id, id: c.id ? { not: c.id } : undefined, Therapy: { is_purification: true }, scheduled_date: { gte: stay.start_date, lte: c.scheduled_date }, ...HAPPENING },
      include: { Patient: true, Therapy: true }, orderBy: { scheduled_date: 'asc' },
    });
    if (!purge) return null;
    const who = (purge.Patient?.name || 'They').split(' ')[0];
    // The order the course needs: the day before the purification, if the stay and the calendar still have it (#528).
    const eve = new Date(purge.scheduled_date.getTime() - 86400000);
    const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
    const today = centreClock(settings?.timezone || 'Asia/Kolkata').date;
    const eveISO = eve.toISOString().slice(0, 10);
    const earlier: Action[] = eve >= stay.start_date && eveISO >= today ? [{ kind: 'set_date', label: `Book ${dayOf(eve)} instead`, date: eveISO }] : [];
    return { reason: 'AFTER_PURIFICATION', message: `${therapy.name} prepares for a purification, and ${who}'s ${purge.Therapy?.name} is on ${dayOf(purge.scheduled_date)}.`, actions: [...earlier, { kind: 'book_anyway', label: 'Book anyway' }] };
  }
  const had = await prisma.appointment.findFirst({
    where: { patient_id: c.patient_id, therapy_id: c.therapy_id, id: c.id ? { not: c.id } : undefined, scheduled_date: { gte: stay.start_date, lte: stay.end_date }, ...HAPPENING },
    include: { Patient: true }, orderBy: { scheduled_date: 'asc' },
  });
  if (!had) return null;
  const first = (had.Patient?.name || 'They').split(' ')[0];
  const day = dayOf(had.scheduled_date);
  return { reason: 'ONCE_PER_COURSE', message: `${therapy.name} is given once a stay, and ${first}'s is on ${day}.`, actions: [{ kind: 'book_anyway', label: 'Book anyway' }] };
}

/**
 * When the day stops having room (#979): the first hour from which no therapist
 * on shift has a free hour left. A screen shows it; it never works it out.
 * Rooms and skills are left out: at a full centre the hands run out first.
 * The reason is the server's too (#1023): a day with nobody in is not a busy one.
 */
export function fullFrom(ctx: DayContext): { from: string; why: string } | null {
  // Where guests have no treatments of their own, nobody waits for a therapist's free hour.
  if (ctx.settings?.own_treatments === false || centreClosed(ctx.settings, ctx.timeOff, ctx.day)) return null;
  const open = toMinutes(ctx.settings?.opening_time || '09:00');
  const close = toMinutes(ctx.settings?.closing_time || '18:00');
  const therapists = new Set(ctx.staff.filter((s) => s.role !== 'doctor').map((s) => s.id));
  const working = staffDay(ctx).filter((w) => therapists.has(w.staff_id) && !w.off);
  const freeAt = (m: number) => working.some((w) => !w.busy.some((b) => overlaps(b.s, b.e, m, m + 60)));
  let last = -1;
  for (let m = open; m + 60 <= close; m += 15) if (freeAt(m)) last = m;
  const from = last < 0 ? Math.floor(open / 60) * 60 : Math.ceil((last + 1) / 60) * 60;
  // A last hour that is taken is an ordinary day, not a full one.
  if (from + 120 > close) return null;
  return { from: `${String(from / 60).padStart(2, '0')}:00`, why: working.length ? inWords('no therapist has a free hour') : inWords('no therapist is in') };
}
