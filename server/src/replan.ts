/**
 * One planner for a day's broken treatments, and the only place the order of
 * preference is written down.
 *
 * The daily crisis in a residential centre is not a no-show, it is a therapist
 * not turning up. A resident's day is anchored to their meals, their other
 * treatments and the stage of their purification, so the order of preference is
 * not negotiable:
 *
 *   1. same time, same room, another pair of hands   — applied
 *   2. same day, another time                        — applied
 *   3. the absent therapist is the resident's own: the time kept with another,
 *      or later with their own, or cancel (#1043)    — asked, the first selected
 *   4. otherwise ask (#135): the next free day, or cancel the treatment
 *
 * Tiers 1 and 2 are recoveries. Anything else changes which side of the diet
 * plan the resident eats from, where they are in their course, or who treats
 * them, so it is put to the admin: only their Accept applies it.
 */
import { PrismaClient, Prisma } from '@prisma/client';
import { loadEvents } from './programme.js';
import { centreClock, centreClosed, coversRequiredEvent, type RequiredEventRow, gives, offOnDay, staffAwayOnDay, stayOn, overlaps, startedBefore, roomEventBusy, staffEventBusy, teamOf, toMinutes, type Clock, type EventRow, type OffRow } from './availability.js';
import { HAPPENING, findConflict, loadDay, type Action, type Conflict, type TreatmentLimits } from './appointmentGuard.js';
import { inWords } from './words.js';

/** Which of the tier 4 choices a move is. */
export type Choice = 'this_time_only' | 'next_free_day' | 'cancel';

export type Move = {
  appointment_id: string;
  patient_name: string;
  therapy_name: string;
  tier: 1 | 2 | 3;
  /** Set on a tier 4 answer: what kind of choice this is. */
  choice?: Choice;
  /** A few words after the label: "their own therapist", "9 days later". */
  note?: string;
  /** Cancel the treatment instead of moving it. Kept as cancelled; Undo restores it. */
  cancel?: boolean;
  /** Tier 4: every choice for this row, the selected one included. */
  choices?: Move[];
  from: { staff_name: string; start_time: string; date: string; room_id: string | null };
  /** `staff_id` leads; `co_staff_ids` is everyone else on the treatment. */
  to: { staff_id: string | null; co_staff_ids: string[]; staff_name: string; start_time: string; date: string; room_id: string | null; room_name: string };
  /** True when the admin chose this row themselves and the plan must keep it. */
  pinned?: boolean;
};

/** A row the admin has decided for themselves. The plan fits around it. */
export type Pin = {
  appointment_id: string;
  staff_id: string | null;
  co_staff_ids?: string[];
  start_time: string;
  date: string;
  room_id: string | null;
  cancel?: boolean;
};

export type Unplaced = {
  appointment_id: string;
  patient_name: string;
  therapy_name: string;
  start_time: string;
  reason: string;
  /** Tier 4 with nothing selected: what the admin can still pick. */
  choices?: Move[];
  /** The fix for the cause, when the cause is the team (#368). */
  actions?: Action[];
};

export type ReplanResult = {
  batch_id: string | null;
  staff_name: string;
  date: string;
  moved: Move[];
  proposed: Move[];
  unplaced: Unplaced[];
};

const minutesToTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
type Busy = { s: number; e: number };
const free = (busy: Busy[] | undefined, s: number, e: number) => !(busy || []).some((b) => overlaps(b.s, b.e, s, e));

/**
 * Plan a day.
 *
 * Every treatment that has to move is planned against one running picture of
 * the day, so two answers can never take the same room at the same minute. That
 * is the difference between this and asking the same question once per problem:
 * separately, two clashing treatments were both told to move to 12:00.
 *
 * `appointmentIds` says what is being rehoused — a therapist's whole day, or
 * whatever Verify found wrong. `pins` are the rows the admin has decided for
 * themselves: they are placed first and never moved, and everything else fits
 * around them.
 */
export async function planDay(
  staffId: string | null,
  date: Date,
  prisma: PrismaClient,
  opts: {
    apply?: boolean;
    timeOffId?: string;
    /** The treatments to rehouse. Defaults to everything on `staffId`. */
    appointmentIds?: string[];
    /** Rows the admin has already decided. */
    pins?: Pin[];
    /** Therapists already offered, so asking again gives a different answer. */
    excludeStaffIds?: string[];
    /** The centre's clock. Defaults to now; tests pass a fixed one. */
    now?: Clock;
    /** Off this day altogether: only a later day is an answer (a lighter day). */
    laterOnly?: boolean;
  } = {},
): Promise<ReplanResult> {
  const [absent, settings, staff, therapies, rooms, patients, events, timeOff, stays] = await Promise.all([
    staffId ? prisma.staff.findUnique({ where: { id: staffId } }) : Promise.resolve(null),
    prisma.settings.findUnique({ where: { id: 'singleton' } }),
    prisma.staff.findMany({ where: { is_active: true } }),
    prisma.therapy.findMany(),
    prisma.therapyRoom.findMany({ where: { is_active: true } }),
    prisma.patient.findMany(),
    loadEvents(prisma, date) as Promise<EventRow[]>,
    prisma.timeOff.findMany(),
    prisma.patientStay.findMany(),
  ]);

  const open = toMinutes(settings?.opening_time || '09:00');
  const close = toMinutes(settings?.closing_time || '18:00');
  const enforceGender = settings?.enforce_gender_match !== false;
  // What has started stays where it is: the plan never rewrites a treatment
  // that already happened, and never moves one to a time already gone.
  const cutoff = startedBefore(opts.now ?? centreClock(settings?.timezone || 'Asia/Kolkata'), date);
  const firstSlot = cutoff > open ? open + Math.ceil((cutoff - open) / 30) * 30 : open;
  // The guard refuses a closed day, so no tier may offer one: not this day, not a later one.
  const closedOn = (d: Date) => centreClosed(settings, timeOff, d) !== null;
  const therapyById = new Map(therapies.map((t) => [t.id, t]));
  const patientById = new Map(patients.map((p) => [p.id, p]));
  const staffById = new Map(staff.map((s) => [s.id, s]));

  const dayAppointments = await prisma.appointment.findMany({
    where: { scheduled_date: date, ...HAPPENING },
  });
  // The treatments being rehoused: a therapist's whole day, or the single
  // session Verify is fixing.
  const wanted = opts.appointmentIds ? new Set(opts.appointmentIds) : null;
  // A therapist out for some hours keeps the treatments outside them.
  const staffOff = staffId ? offOnDay(timeOff, 'staff', staffId, date) : [];
  const inWindow = (a: { start_time: string; duration_minutes: number }) =>
    staffOff.length === 0 || staffOff.some((b) => overlaps(b.s, b.e, toMinutes(a.start_time), toMinutes(a.start_time) + a.duration_minutes));
  // Asked for by name, a treatment under way is rehoused too: the day check only
  // asks for one when its therapist or room is not there (#367).
  const mine = dayAppointments
    .filter((a) => toMinutes(a.start_time) >= cutoff || (wanted?.has(a.id) && toMinutes(a.start_time) + a.duration_minutes > cutoff))
    .filter((a) => (wanted ? wanted.has(a.id) : Boolean(staffId) && teamOf(a).includes(staffId as string) && inWindow(a)))
    .sort((a, b) => toMinutes(a.start_time) - toMinutes(b.start_time));
  const mineIds = new Set(mine.map((a) => a.id));
  const pinnedBy = new Map((opts.pins || []).map((p) => [p.appointment_id, p]));

  // Busy maps for the day, with the absent therapist's own bookings left out —
  // they are the ones being rehoused.
  const staffBusy: Record<string, Busy[]> = {};
  const roomBusy: Record<string, Busy[]> = {};
  const patientBusy: Record<string, Busy[]> = {};
  const addBusy = (map: Record<string, Busy[]>, key: string | null, s: number, e: number) => {
    if (!key) return;
    map[key] ??= [];
    map[key].push({ s, e });
  };
  for (const a of dayAppointments) {
    if (mineIds.has(a.id)) continue;
    const s = toMinutes(a.start_time);
    const e = s + a.duration_minutes;
    for (const id of teamOf(a)) addBusy(staffBusy, id, s, e);
    addBusy(roomBusy, a.room_id, s, e);
    addBusy(patientBusy, a.patient_id, s, e);
  }
  for (const s of staff) {
    for (const b of staffEventBusy(events, s.id, date)) addBusy(staffBusy, s.id, b.s, b.e);
    for (const b of staffAwayOnDay(timeOff, s, date)) addBusy(staffBusy, s.id, b.s, b.e);
  }
  for (const r of rooms) for (const b of [...offOnDay(timeOff, 'room', r.id, date), ...roomEventBusy(events, r.id, date)]) addBusy(roomBusy, r.id, b.s, b.e);
  const roomName = (id: string | null) => rooms.find((r) => r.id === id)?.name || '';
  for (const a of mine) {
    // The resident still owes this hour to the treatment being rehoused, so
    // their own slot is only busy for the others.
    const s = toMinutes(a.start_time);
    const e = s + a.duration_minutes;
    for (const other of mine) {
      if (other.id === a.id) continue;
      addBusy(patientBusy, other.patient_id, s, e);
    }
  }

  const teamName = (ids: (string | null)[]) =>
    ids.filter(Boolean).map((id) => staffById.get(id as string)?.name || 'Unknown').join(' and ') || 'Unassigned';
  const beforeOf = (a: (typeof dayAppointments)[number]) => ({
    status: a.status,
    staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, start_time: a.start_time, scheduled_date: a.scheduled_date.toISOString(),
  });

  const moved: Move[] = [];
  const proposed: Move[] = [];
  // Later days, read once each, and the slots this plan has already taken on them.
  const laterDays: Record<string, Awaited<ReturnType<typeof prisma.appointment.findMany>>> = {};
  const laterTaken: { date: string; team: string[]; room: string; patient: string; therapy: string; s: number; e: number }[] = [];
  const unplaced: Unplaced[] = [];
  const writes: { appointment_id: string; before: Record<string, unknown>; after: Record<string, unknown> }[] = [];

  // The admin's own choices go down first, so the rest of the plan fits around
  // them rather than the other way round.
  for (const appt of mine) {
    const pin = pinnedBy.get(appt.id);
    if (!pin) continue;
    const therapy = therapyById.get(appt.therapy_id);
    const patient = patientById.get(appt.patient_id);
    const s = toMinutes(pin.start_time);
    const e = s + appt.duration_minutes;
    const pinCo = pin.co_staff_ids || [];
    if (pin.date === ymd(date) && !pin.cancel) {
      for (const id of teamOf({ staff_id: pin.staff_id, co_staff_ids: pinCo })) addBusy(staffBusy, id, s, e);
      addBusy(roomBusy, pin.room_id, s, e);
      addBusy(patientBusy, appt.patient_id, s, e);
    }
    const move: Move = {
      appointment_id: appt.id,
      patient_name: patient?.name || 'Unknown',
      therapy_name: therapy?.name || 'Treatment',
      tier: pin.date === ymd(date) ? (pin.start_time === appt.start_time ? 1 : 2) : 3,
      from: { staff_name: staffById.get(appt.staff_id || '')?.name || 'Unassigned', start_time: appt.start_time, date: ymd(date), room_id: appt.room_id },
      to: {
        staff_id: pin.staff_id,
        co_staff_ids: pinCo,
        staff_name: teamName([pin.staff_id, ...pinCo]),
        start_time: pin.start_time,
        date: pin.date,
        room_id: pin.room_id,
        room_name: roomName(pin.room_id),
      },
      pinned: true,
      cancel: pin.cancel || undefined,
    };
    moved.push(move);
    writes.push({
      appointment_id: appt.id,
      before: beforeOf(appt),
      after: pin.cancel ? { ...beforeOf(appt), status: 'cancelled' } : { staff_id: pin.staff_id, co_staff_ids: pinCo, room_id: pin.room_id, start_time: pin.start_time, scheduled_date: new Date(`${pin.date}T00:00:00.000Z`).toISOString() },
    });
  }

  for (const appt of mine) {
    if (pinnedBy.has(appt.id)) continue;
    const therapy = therapyById.get(appt.therapy_id);
    const patient = patientById.get(appt.patient_id);
    // The last day of the stay they are on: a later day past it is not theirs.
    const stayEnds = stayOn(stays.filter((s) => s.patient_id === appt.patient_id), date)?.end_date ?? null;
    const duration = appt.duration_minutes;
    const start = toMinutes(appt.start_time);
    const names = {
      patient_name: patient?.name || 'Unknown',
      therapy_name: therapy?.name || 'Treatment',
      from: { staff_name: absent?.name || staffById.get(appt.staff_id || '')?.name || 'Unassigned', start_time: appt.start_time, date: ymd(date), room_id: appt.room_id },
    };

    const own = patient?.preferred_staff_id ?? null;
    const needed = Math.max(1, therapy?.staff_required ?? 1);

    /** `today` false: a later day, where the absent therapist may be back. */
    const qualified = (s: (typeof staff)[number], today = true) => {
      if (today && s.id === staffId) return false;
      if (opts.excludeStaffIds?.includes(s.id)) return false;
      if (!therapy || !gives(s, therapy)) return false;
      if (enforceGender && therapy?.requires_gender_match && patient && s.gender !== patient.gender) return false;
      return true;
    };
    // The resident's own therapist first when they have one; the least busy
    // otherwise, so a swap does not pile the day onto one person.
    const candidates = staff
      .filter((s) => qualified(s))
      .sort((a, b) => {
        const pref = (s: string) => (patient?.preferred_staff_id === s ? -1 : 0);
        return pref(a.id) - pref(b.id) || (staffBusy[a.id]?.length || 0) - (staffBusy[b.id]?.length || 0);
      });

    /**
     * A full team for one slot, or null. Whoever is on the treatment already
     * and can stay, stays: a therapist off replaces one seat, not the pair.
     * `isFree` says whether someone can work that slot. `lock` leads with that
     * therapist or not at all.
     */
    const teamFor = (isFree: (sid: string) => boolean, today = true, lock: string | null = null): string[] | null => {
      const ok = (sid: string, team: string[]) => {
        const s = staffById.get(sid);
        return Boolean(s && qualified(s, today) && isFree(sid) && !team.includes(sid));
      };
      const team: string[] = [];
      if (lock) {
        if (!ok(lock, team)) return null;
        team.push(lock);
      }
      for (const sid of teamOf(appt)) if (team.length < needed && ok(sid, team)) team.push(sid);
      for (const s of candidates) if (team.length < needed && ok(s.id, team)) team.push(s.id);
      return team.length === needed ? team : null;
    };

    const canTake = (sid: string, s: number, e: number) => free(staffBusy[sid], s, e);
    // The guard refuses these hours (#670), so no tier may offer them.
    // Outside the centre's hours too (#1297): "same time" is no answer for a treatment after closing.
    const shut = (d: Date, s: number, e: number) => s < open || e > close ||
      [...(appt.therapy_id ? offOnDay(timeOff, 'therapy', appt.therapy_id, d) : []), ...offOnDay(timeOff, 'patient', appt.patient_id, d)].some((b) => overlaps(b.s, b.e, s, e));
    // A new time never covers a whole required event such as Lunch: the day check would report it (#1135).
    const meal = (d: Date, s: number, e: number) => !!coversRequiredEvent(events as RequiredEventRow[], d, s, e, null, appt.patient_id);
    const roomFor = (s: number, e: number) => {
      if (appt.room_id && free(roomBusy[appt.room_id], s, e)) return appt.room_id;
      const alt = rooms.find(
        (r) => (therapy?.required_amenities || []).every((a) => r.amenities.includes(a)) && free(roomBusy[r.id], s, e),
      );
      return alt?.id ?? null;
    };

    type Slot = { team: string[]; start: number; room: string; tier: 1 | 2 | 3; date: string };
    /** Tier 1, else tier 2: this day, first the same time and then any time. */
    const sameDay = (): Slot | null => {
      if (closedOn(date)) return null;
      const team = !shut(date, start, start + duration) && teamFor((sid) => canTake(sid, start, start + duration));
      const room = team && roomFor(start, start + duration);
      if (team && room) return { team, start, room, tier: 1, date: ymd(date) };
      for (let t = firstSlot; t + duration <= close; t += 30) {
        if (!free(patientBusy[appt.patient_id], t, t + duration) || shut(date, t, t + duration) || meal(date, t, t + duration)) continue;
        const r = roomFor(t, t + duration);
        if (!r) continue;
        const tm = teamFor((sid) => canTake(sid, t, t + duration));
        if (tm) return { team: tm, start: t, room: r, tier: 2, date: ymd(date) };
      }
      return null;
    };
    /**
     * The first later day and time, within `days`, where the team, a room and
     * the resident are all free. Any time in the centre's hours, not only the
     * same one, never on top of the resident's own day and never after their
     * stay ends; `lock` keeps it to that one therapist.
     */
    const laterSlot = async (days: number, lock: string | null = null): Promise<Slot | null> => {
      for (let i = 1; i <= days; i++) {
        const other = new Date(date);
        other.setDate(date.getDate() + i);
        if (stayEnds && other > stayEnds) return null;
        if (closedOn(other)) continue;
        const key = ymd(other);
        // The doctor ruled treatments out that day: the guard would refuse it.
        if (!therapy?.is_consultation && (patient?.treatment_limits as TreatmentLimits | null | undefined)?.rest_days?.some((r) => r.date === key)) continue;
        const otherDay = (laterDays[key] ??= await prisma.appointment.findMany({ where: { scheduled_date: other, ...HAPPENING } }));
        const taken = laterTaken.filter((x) => x.date === key);
        // A course is one a day: not onto a day the resident already has this therapy.
        if (appt.total_sessions > 1 && (otherDay.some((a) => a.patient_id === appt.patient_id && a.therapy_id === appt.therapy_id && a.id !== appt.id) || taken.some((x) => x.patient === appt.patient_id && x.therapy === appt.therapy_id))) continue;
        const hits = (a: { start_time: string; duration_minutes: number }, s: number, e: number) =>
          overlaps(toMinutes(a.start_time), toMinutes(a.start_time) + a.duration_minutes, s, e);
        for (let t = open; t + duration <= close; t += 30) {
          const e = t + duration;
          const patientFree = !otherDay.some((a) => a.patient_id === appt.patient_id && a.id !== appt.id && hits(a, t, e)) &&
            !taken.some((x) => x.patient === appt.patient_id && overlaps(x.s, x.e, t, e));
          if (!patientFree || shut(other, t, e) || meal(other, t, e)) continue;
          const busyThen = (sid: string) =>
            otherDay.some((a) => a.id !== appt.id && teamOf(a).includes(sid) && hits(a, t, e)) ||
            taken.some((x) => x.team.includes(sid) && overlaps(x.s, x.e, t, e)) ||
            staffEventBusy(events, sid, other).some((b) => overlaps(b.s, b.e, t, e)) ||
            staffAwayOnDay(timeOff, staff.find((x) => x.id === sid) ?? { id: sid }, other).some((b) => overlaps(b.s, b.e, t, e));
          const team = teamFor((sid) => !busyThen(sid), false, lock);
          if (!team) continue;
          const room = rooms.find(
            (r) =>
              (therapy?.required_amenities || []).every((a) => r.amenities.includes(a)) &&
              !otherDay.some((a) => a.id !== appt.id && a.room_id === r.id && hits(a, t, e)) &&
              !taken.some((x) => x.room === r.id && overlaps(x.s, x.e, t, e)) &&
              ![...offOnDay(timeOff, 'room', r.id, other), ...roomEventBusy(events, r.id, other)].some((b) => overlaps(b.s, b.e, t, e)),
          );
          if (room) return { team, start: t, room: room.id, tier: 3, date: key };
        }
      }
      return null;
    };

    const moveOf = (slot: Slot, extra: Partial<Move> = {}): Move => {
      const [lead, ...co] = slot.team;
      return {
        appointment_id: appt.id,
        ...names,
        tier: slot.tier,
        to: { staff_id: lead, co_staff_ids: co, staff_name: teamName(slot.team), start_time: minutesToTime(slot.start), date: slot.date, room_id: slot.room, room_name: roomName(slot.room) },
        ...extra,
      };
    };
    /** Hold the slot in the running picture, so no later answer takes it too. */
    const hold = (slot: Slot) => {
      const end = slot.start + duration;
      if (slot.date !== ymd(date)) {
        laterTaken.push({ date: slot.date, team: slot.team, room: slot.room, patient: appt.patient_id, therapy: appt.therapy_id, s: slot.start, e: end });
        return;
      }
      for (const sid of slot.team) addBusy(staffBusy, sid, slot.start, end);
      addBusy(roomBusy, slot.room, slot.start, end);
      addBusy(patientBusy, appt.patient_id, slot.start, end);
    };

    const daysLater = (d: string) => Math.round((Date.parse(d) - Date.parse(ymd(date))) / 86400000);
    const cancel: Move = {
      appointment_id: appt.id,
      ...names,
      tier: 2,
      choice: 'cancel',
      cancel: true,
      note: 'kept as cancelled, can be undone',
      to: { staff_id: appt.staff_id, co_staff_ids: appt.co_staff_ids, staff_name: '', start_time: appt.start_time, date: ymd(date), room_id: appt.room_id, room_name: roomName(appt.room_id) },
    };
    const here = opts.laterOnly ? null : sameDay();
    // Tier 3 — their own therapist is the one away: the time is kept with
    // someone else, and a later day with their own is offered beside it (#1043).
    const ownAway = Boolean(own && appt.staff_id === own && here && !here.team.includes(own));
    const back = ownAway ? await laterSlot(30, own) : null;
    const ownName = staffById.get(own || '')?.name || inWords('their therapist');
    if (here && back) {
      hold(here);
      const n = daysLater(back.date);
      const keep = moveOf(here, { choice: 'this_time_only', note: inWords(`this time only; ${ownName} stays their therapist`) });
      const later = moveOf(back, { choice: 'next_free_day', note: inWords(`their therapist, ${n} day${n === 1 ? '' : 's'} later`) });
      proposed.push({ ...keep, choices: [keep, later, cancel] });
      continue;
    }
    // Tiers 1 and 2 — this day, applied.
    if (here) {
      hold(here);
      moved.push(moveOf(here));
      writes.push({
        appointment_id: appt.id,
        before: beforeOf(appt),
        after: { staff_id: here.team[0], co_staff_ids: here.team.slice(1), room_id: here.room, start_time: minutesToTime(here.start) },
      });
      continue;
    }

    // Tier 4 — ask: the next free day of their stay, or cancel. Never a day
    // after they have left (#1075). Cancel is never picked for them.
    const next = await laterSlot(30);
    if (next) {
      const n = daysLater(next.date);
      const pick = moveOf(next, { choice: 'next_free_day', note: `${n} day${n === 1 ? '' : 's'} later` });
      hold(next);
      proposed.push({ ...pick, choices: [pick, cancel] });
      continue;
    }
    const choices = [cancel];

    writes.push({
      appointment_id: appt.id,
      before: beforeOf(appt),
      // The absent therapist's name comes off: it reads as covered, and the
      // warning has to stay lit until someone deals with it. Anyone else on the
      // treatment is still coming in, so they stay on it.
      after: {
        staff_id: appt.staff_id === staffId ? null : appt.staff_id,
        co_staff_ids: appt.co_staff_ids.filter((id) => id !== staffId),
        room_id: appt.room_id,
        start_time: appt.start_time,
      },
    });
    // Too few hands is the cause more often than a full diary: name who is
    // trained and who is in, and offer the fix for that (#368).
    const trained = staff.filter((s) => qualified(s, false));
    const inThen = trained.filter((s) => s.id !== staffId && !staffAwayOnDay(timeOff, s, date).some((b) => overlaps(b.s, b.e, start, start + duration)));
    const listed = (xs: typeof staff) => xs.map((s) => s.name).join(' and ');
    const gendered = enforceGender && therapy?.requires_gender_match ? inWords(" of the patient's gender") : '';
    const hands = needed === 1 ? inWords(`a therapist${gendered}`) : inWords(`${["", "one", "two", "three"][needed] ?? needed} therapists${gendered}`);
    const short = trained.length < needed
      ? `${names.therapy_name} needs ${hands}, and ${trained.length ? `only ${listed(trained)} ${trained.length === 1 ? 'is' : 'are'} trained in it` : 'nobody here is trained in it'}.`
      : inThen.length < needed
        ? `${names.therapy_name} needs ${hands}, and ${inThen.length ? `only ${listed(inThen)} ${inThen.length === 1 ? 'is' : 'are'} in that day` : 'nobody trained in it is in that day'}.`
        : null;
    const actions: Action[] = short ? [
      { kind: 'add_staff', label: inWords(`Add a therapist for ${names.therapy_name}`), therapy_id: appt.therapy_id, ...(gendered && patient ? { gender: patient.gender } : {}) },
      ...(needed > 1 && inThen.length >= 1 ? [{ kind: 'allow_fewer' as const, label: `Let ${inThen.length === 1 ? inWords('one therapist') : inWords(`${inThen.length} therapists`)} give ${names.therapy_name}`, therapy_id: appt.therapy_id, count: inThen.length }] : []),
    ] : [];
    unplaced.push({
      appointment_id: appt.id,
      patient_name: names.patient_name,
      therapy_name: names.therapy_name,
      start_time: appt.start_time,
      choices,
      actions,
      reason: short ?? (candidates.length === 0
        ? inWords(`No other therapist is trained in ${names.therapy_name}${enforceGender && therapy?.requires_gender_match ? ` and matches the patient's gender` : ''}. It can be cancelled.`)
        : inWords(`Every therapist trained in ${names.therapy_name} is booked for the next 30 days. It can be cancelled.`)),
    });
  }

  let batch_id: string | null = null;
  if (opts.apply && writes.length > 0) {
    for (const w of writes) {
      await prisma.appointment.update({
        where: { id: w.appointment_id },
        data: {
          staff_id: (w.after.staff_id as string | null) ?? null,
          co_staff_ids: (w.after.co_staff_ids as string[] | undefined) ?? [],
          room_id: (w.after.room_id as string | null) ?? null,
          start_time: w.after.start_time as string,
          // A pinned row can be on another day; everything the planner decides
          // by itself stays on this one.
          scheduled_date: w.after.scheduled_date ? new Date(w.after.scheduled_date as string) : undefined,
          status: w.after.status === 'cancelled' ? 'cancelled' : undefined,
        },
      });
    }
    const row = await prisma.auditLog.create({
      data: {
        admin_id: 'admin',
        action: 'replan',
        entity_type: 'staff',
        entity_id: staffId ?? '',
        old_value: { writes, time_off_id: opts.timeOffId ?? null, date: ymd(date) } as unknown as Prisma.InputJsonValue,
        new_value: { moved, proposed, unplaced, staff_name: absent?.name || '' } as unknown as Prisma.InputJsonValue,
      },
    });
    batch_id = row.id;
  }

  return { batch_id, staff_name: absent?.name || inWords('Therapist'), date: ymd(date), moved, proposed, unplaced };
}

/**
 * Write a plan the admin has confirmed, as one batch with one Undo.
 *
 * The moves are checked once more on the way in, because the plan was worked
 * out a moment ago and the day may have moved since — a refusal here is the
 * whole point of the guard, not a surprise.
 */
export async function applyPlan(
  moves: { appointment_id: string; staff_id: string | null; co_staff_ids?: string[]; room_id: string | null; start_time: string; date: string; cancel?: boolean; /** Why it was cancelled, kept on the treatment. */ reason?: string }[],
  prisma: PrismaClient,
  opts: { timeOffId?: string; /** What the batch was for, kept for the Log. */ about?: Record<string, unknown> } = {},
): Promise<{ batch_id: string; applied: number }> {
  const writes: { appointment_id: string; before: Record<string, unknown>; after: Record<string, unknown> }[] = [];
  for (const m of moves) {
    const before = await prisma.appointment.findUnique({ where: { id: m.appointment_id } });
    if (!before) continue;
    if (m.cancel) {
      // Kept, not deleted: Undo puts it back as it was.
      await prisma.appointment.update({ where: { id: m.appointment_id }, data: { status: 'cancelled', cancel_reason: m.reason ?? null } });
    } else {
      await prisma.appointment.update({
        where: { id: m.appointment_id },
        data: { staff_id: m.staff_id, co_staff_ids: m.co_staff_ids ?? [], room_id: m.room_id, start_time: m.start_time, scheduled_date: new Date(`${m.date}T00:00:00.000Z`) },
      });
    }
    writes.push({
      appointment_id: m.appointment_id,
      before: { status: before.status, staff_id: before.staff_id, co_staff_ids: before.co_staff_ids, room_id: before.room_id, start_time: before.start_time, scheduled_date: before.scheduled_date.toISOString() },
      after: { staff_id: m.staff_id, co_staff_ids: m.co_staff_ids ?? [], room_id: m.room_id, start_time: m.start_time, scheduled_date: `${m.date}T00:00:00.000Z` },
    });
  }
  const row = await prisma.auditLog.create({
    data: {
      admin_id: 'admin',
      action: 'dayfix',
      entity_type: 'appointment',
      entity_id: writes[0]?.appointment_id || '',
      old_value: { writes, date: moves[0]?.date ?? null, time_off_id: opts.timeOffId ?? null } as unknown as Prisma.InputJsonValue,
      new_value: { applied: writes.length, ...opts.about } as unknown as Prisma.InputJsonValue,
    },
  });
  return { batch_id: row.id, applied: writes.length };
}

/**
 * Accept a plan: every move goes through the guard a booking goes through, and
 * only if all pass is anything written. Verify's Accept and the assistant's
 * plan/apply (#120) both come here, so neither can write what the other refuses.
 */
export async function acceptPlan(
  moves: Pin[],
  prisma: PrismaClient,
  opts: { timeOffId?: string } = {},
): Promise<{ batch_id: string; applied: number } | { missing: string } | { conflict: Conflict & { appointment_id: string } }> {
  for (const m of moves) {
    // Cancelling frees a slot; there is nothing for the guard to refuse.
    if (m.cancel) continue;
    const appt = await prisma.appointment.findUnique({ where: { id: m.appointment_id } });
    if (!appt) return { missing: m.appointment_id };
    const ctx = await loadDay(new Date(m.date), prisma);
    const conflict = findConflict({
      id: appt.id,
      scheduled_date: new Date(m.date),
      start_time: m.start_time,
      duration_minutes: appt.duration_minutes,
      staff_id: m.staff_id,
      co_staff_ids: m.co_staff_ids,
      room_id: m.room_id,
      patient_id: appt.patient_id,
      therapy_id: appt.therapy_id,
    }, ctx);
    if (conflict) return { conflict: { ...conflict, appointment_id: m.appointment_id } };
  }
  return applyPlan(moves, prisma, opts);
}

/**
 * A therapist's whole day, rehoused. The absence path and the button in Verify
 * both come here, and it is `planDay` underneath — one ladder, one set of rules.
 */
export const replanStaffDay = (
  staffId: string,
  date: Date,
  prisma: PrismaClient,
  opts: { apply?: boolean; timeOffId?: string; now?: Clock } = {},
) => planDay(staffId, date, prisma, opts);

/**
 * A room's day while it is out of use (#659), or a guest's while they are away for some hours (#1240): the treatments in the hours it is
 * out, rehoused in one pass and recorded against the absence so deleting it or
 * Undo puts them back.
 */
export async function replanRoomDay(
  off: OffRow & { id: string; entity_id: string | null },
  date: Date,
  prisma: PrismaClient,
  opts: { now?: Clock } = {},
) {
  const guest = off.entity_type === 'patient';
  const hours = offOnDay([off], guest ? 'patient' : 'room', off.entity_id ?? '', date);
  const ids = (await prisma.appointment.findMany({ where: { ...HAPPENING, scheduled_date: date, ...(off.entity_type === 'center' ? {} : guest ? { patient_id: off.entity_id! } : { room_id: off.entity_id }) }, select: { id: true, start_time: true, duration_minutes: true } }))
    .filter((a) => hours.some((b) => overlaps(b.s, b.e, toMinutes(a.start_time), toMinutes(a.start_time) + a.duration_minutes)))
    .map((a) => a.id);
  return planDay(null, date, prisma, { ...opts, apply: true, timeOffId: off.id, appointmentIds: ids });
}

/**
 * Closing the centre with treatments booked (#933): each closed day's treatments
 * move to the next open day, planned in one pass per day by `planDay`, which
 * knows closed days are not on offer. Days go in order and each is written
 * before the next is planned, so a move from one day cannot meet a move from
 * another on the same minute. Written through the guard as one batch a day,
 * recorded against the closure so deleting it puts the treatments back.
 *
 * Only a move to a later day inside the resident's stay is taken. What cannot
 * be placed there stays where it is and is counted in `left`, for the admin.
 */
/** Where a treatment on a closed day can go: a later day inside the stay, or nowhere. The day check counts with it (#1048). */
export function offClosedDay(m: Move, day: Date): Move | undefined {
  return m.to.date !== ymd(day) && !m.cancel ? m : m.choices?.find((c) => c.choice === 'next_free_day');
}

export async function moveOffClosedDays(from: string, to: string, prisma: PrismaClient, opts: { timeOffId?: string; now?: Clock } = {}) {
  let moved = 0;
  let left = 0;
  const landed: string[] = [];
  const batches: string[] = [];
  // ponytail: capped at 31 days, as one plan; a longer closure moves its first month.
  for (let d = new Date(`${from}T00:00:00.000Z`), n = 0; ymd(d) <= to && n < 31; d.setUTCDate(d.getUTCDate() + 1), n++) {
    const day = new Date(d);
    const ctx = await loadDay(day, prisma);
    if (!ctx.appointments.length || !centreClosed(ctx.settings, ctx.timeOff, day)) continue;
    const plan = await planDay(null, day, prisma, { appointmentIds: ctx.appointments.map((a) => a.id), now: opts.now });
    const taken: Pin[] = [];
    for (const m of [...plan.moved, ...plan.proposed]) {
      const pick = offClosedDay(m, day);
      if (pick) taken.push({ appointment_id: pick.appointment_id, staff_id: pick.to.staff_id, co_staff_ids: pick.to.co_staff_ids, room_id: pick.to.room_id, start_time: pick.to.start_time, date: pick.to.date });
    }
    // Only treatments that have not started are the plan's to move.
    const movable = new Set([...plan.moved, ...plan.proposed, ...plan.unplaced].map((x) => x.appointment_id));
    const written = taken.length ? await acceptPlan(taken, prisma, { timeOffId: opts.timeOffId }) : null;
    const ok = written && 'batch_id' in written;
    if (ok) { batches.push(written.batch_id); moved += taken.length; landed.push(...taken.map((t) => t.date)); }
    left += movable.size - (ok ? taken.length : 0);
  }
  landed.sort();
  return { moved, left, batches, first: landed[0] ?? null, last: landed[landed.length - 1] ?? null };
}

/**
 * A guest unwell for a day (#1328): their treatments that have not started move
 * to a later day of the stay, or are cancelled. What finds no other day is
 * cancelled too, so the day is clear. One batch against the time off, so
 * deleting that is the one Undo. The doctor's visit stays.
 */
export async function restPatientDay(patientId: string, date: Date, prisma: PrismaClient, opts: { timeOffId: string; cancel: boolean; from?: string }) {
  const appts = await prisma.appointment.findMany({ where: { ...HAPPENING, patient_id: patientId, scheduled_date: date, start_time: { gte: opts.from ?? '00:00' }, Therapy: { is_consultation: false } } });
  if (!appts.length) return { moved: 0, cancelled: 0 };
  const plan = opts.cancel ? null : await planDay(null, date, prisma, { appointmentIds: appts.map((a) => a.id) });
  const found = [...(plan?.moved ?? []), ...(plan?.proposed ?? [])].flatMap((m) => offClosedDay(m, date) ?? []);
  const pins: Pin[] = appts.map((a) => {
    const to = found.find((m) => m.appointment_id === a.id)?.to;
    return to ? { appointment_id: a.id, staff_id: to.staff_id, co_staff_ids: to.co_staff_ids, room_id: to.room_id, start_time: to.start_time, date: to.date }
      : { appointment_id: a.id, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, start_time: a.start_time, date: ymd(date), cancel: true };
  });
  let written = await acceptPlan(pins, prisma, { timeOffId: opts.timeOffId });
  // Something was booked in between: clear the day anyway, which needs no free slot.
  if (!('batch_id' in written)) written = await applyPlan(pins.map((p) => ({ ...p, date: ymd(date), cancel: true })), prisma, { timeOffId: opts.timeOffId });
  const moved = pins.filter((p) => !p.cancel).length;
  return { moved, cancelled: pins.length - moved };
}

/** A guest's treatments on a day that have not started, each with the later day of the stay it could go to, or null. */
export async function lighterChoices(patientId: string, date: string, prisma: PrismaClient, only?: string[]) {
  const on = new Date(`${date}T00:00:00.000Z`);
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const cutoff = startedBefore(centreClock(settings?.timezone || 'Asia/Kolkata'), on);
  const appts = (await prisma.appointment.findMany({ where: { ...HAPPENING, patient_id: patientId, scheduled_date: on, Therapy: { is_consultation: false }, ...(only ? { id: { in: only } } : {}) }, include: { Therapy: { select: { name: true } } }, orderBy: { start_time: 'asc' } }))
    .filter((a) => a.status !== 'completed' && toMinutes(a.start_time) >= cutoff);
  if (!appts.length) return [];
  const plan = await planDay(null, on, prisma, { appointmentIds: appts.map((a) => a.id), laterOnly: true });
  return Promise.all(appts.map(async (a) => {
    const to = plan.proposed.flatMap((m) => (m.appointment_id === a.id && offClosedDay(m, on)) || [])[0]?.to;
    // The planner proposes, the guard decides: a day it would refuse is not offered.
    const ok = to && !findConflict({ id: a.id, scheduled_date: new Date(to.date), start_time: to.start_time, duration_minutes: a.duration_minutes, staff_id: to.staff_id, co_staff_ids: to.co_staff_ids, room_id: to.room_id, patient_id: a.patient_id, therapy_id: a.therapy_id }, await loadDay(new Date(to.date), prisma));
    return { appt: a, later: ok ? to : null };
  }));
}

/**
 * A lighter day: the person chose which treatments stay, and the rest come off,
 * moved to a later day of the stay or cancelled. Unlike a day of no treatments
 * nothing is closed, so more can still be booked. One batch, one Undo.
 */
export async function lightenDay(patientId: string, date: string, off: string[], cancel: boolean, prisma: PrismaClient) {
  const found = await lighterChoices(patientId, date, prisma, off);
  // One started, moved or cancelled since the sheet was opened: say so rather than do half.
  if (!found.length || found.length !== new Set(off).size) return null;
  const pins = found.map(({ appt: a, later }) => later && !cancel
    ? { appointment_id: a.id, staff_id: later.staff_id, co_staff_ids: later.co_staff_ids, room_id: later.room_id, start_time: later.start_time, date: later.date }
    : { appointment_id: a.id, staff_id: a.staff_id, co_staff_ids: a.co_staff_ids, room_id: a.room_id, start_time: a.start_time, date, cancel: true, reason: 'lighter day' });
  const cancelled = pins.filter((p) => 'cancel' in p).length;
  const { batch_id } = await applyPlan(pins, prisma, { about: { lighter: { patient_id: patientId, date } } });
  return { batch_id, moved: pins.length - cancelled, cancelled };
}

/** Put a replan back exactly as it was. */
export async function undoReplan(batchId: string, prisma: PrismaClient, opts: { anyway?: boolean } = {}) {
  const row = await prisma.auditLog.findUnique({ where: { id: batchId } });
  if (!row || (row.action !== 'replan' && row.action !== 'dayfix')) return null;
  const payload = row.old_value as unknown as { writes: { appointment_id: string; before: Record<string, unknown> }[] };
  // The batch is logged after its writes, so a row touched later was changed by someone else since (#911).
  if (!opts.anyway && await prisma.appointment.count({ where: { id: { in: (payload.writes || []).map((w) => w.appointment_id) }, updated_at: { gt: row.timestamp } } })) {
    return { changed_since: true as const };
  }
  for (const w of payload.writes || []) {
    await prisma.appointment.update({
      where: { id: w.appointment_id },
      data: {
        staff_id: (w.before.staff_id as string | null) ?? null,
        // A batch written before co-therapists existed has no list; it had none.
        co_staff_ids: (w.before.co_staff_ids as string[] | undefined) ?? [],
        room_id: (w.before.room_id as string | null) ?? null,
        start_time: w.before.start_time as string,
        scheduled_date: new Date(w.before.scheduled_date as string),
        // Older batches did not record it; they never changed it.
        ...(w.before.status ? { status: w.before.status as 'pending', cancel_reason: null } : {}),
      },
    });
  }
  const summary = row.new_value as unknown as { staff_name?: string; moved?: Move[]; unplaced?: Unplaced[] };
  const restored = (summary.moved || []).length + (summary.unplaced || []).length;
  await prisma.auditLog.update({ where: { id: batchId }, data: { action: 'replan_undone' } });
  return { staff_name: summary.staff_name || inWords('The therapist'), restored };
}
