/**
 * When a therapist is not free. Absences were the only answer for a long time,
 * so a therapist running the 07:30 yoga class could be booked for an Abhyanga
 * at 07:30 — one person, two rooms. An event a therapist is running is time
 * they are not available, exactly as an absence is.
 *
 * Pure, so the rules can be tested without a database.
 */

export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type EventRow = {
  date: Date | null;
  start_date: Date | null;
  end_date: Date | null;
  start_time: string;
  end_time: string;
  activity_name: string;
  recurrence: string | null;
  weekdays: string[];
  staff_id: string | null;
  staff_scope: string | null;
  staff_ids: string[];
  room_id?: string | null;
  /** Set on a class by day of stay: `loadEvents` has already given it its date and guests. */
  from_day?: number | null;
};

export type Busy = { s: number; e: number; label: string };

export type RequiredEventRow = EventRow & { patients_scope: string | null; is_optional: boolean; group_name?: string | null; patient_ids?: string[] };
/**
 * A required all-guests event a treatment from s to e would cover whole. The day
 * check reports one, so the planner must never move a treatment into one (#1135).
 */
export const coversRequiredEvent = (events: RequiredEventRow[], day: Date, s: number, e: number, group?: string | null, patientId?: string | null) =>
  events.find((row) => {
    // A group's shared programme (#1196) is required of that group only.
    const scope = row.patients_scope || 'all';
    // A class by day of stay is required of the guests on that day only.
    const theirs = scope === 'all' || (scope === 'group' && group && row.group_name === group) || (row.from_day && patientId && row.patient_ids?.includes(patientId));
    if (!theirs || row.is_optional) return false;
    if (!eventHitsDay(row, day)) return false;
    return s <= toMinutes(row.start_time) && e >= toMinutes(row.end_time);
  });

/**
 * A person's hours on a day from their weekly pattern (#351): minutes in, null on a day off,
 * undefined when the pattern was never set (then only the centre's hours apply).
 */
export const hoursOn = (weekly: unknown, day: Date): { s: number; e: number } | null | undefined => {
  const w = weekly as Record<string, { start?: unknown; end?: unknown } | null> | null;
  if (!w || !Object.keys(w).length) return undefined;
  const d = w[WEEKDAYS[day.getUTCDay()]];
  return typeof d?.start === 'string' && typeof d?.end === 'string' ? { s: toMinutes(d.start), e: toMinutes(d.end) } : null;
};

export const toMinutes = (t: string) => {
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + m;
};

/**
 * The centre's date and time now, read in its own timezone (Settings.timezone),
 * never the server's or the phone's.
 */
export const centreClock = (timeZone: string, at = new Date()) => {
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-CA', { timeZone, ...o }).format(at);
  return {
    date: part({ year: 'numeric', month: '2-digit', day: '2-digit' }),
    time: part({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  };
};
export type Clock = ReturnType<typeof centreClock>;

/**
 * A treatment starting before this minute of `day` has started, or is over, and
 * stays as it is (#149): all of a past day, none of a future one, and today up to
 * the centre's clock. One in progress stays with whoever is on it.
 */
export const startedBefore = (clock: Clock, day: Date) => {
  const d = day.toISOString().slice(0, 10);
  return d < clock.date ? Infinity : d > clock.date ? -Infinity : toMinutes(clock.time);
};

type Stay = { start_date: Date; end_date: Date };
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** The stay a resident is on that day, if any. Stays are whole days. */
export const stayOn = (stays: Stay[], day: Date) =>
  stays.find((s) => isoDay(s.start_date) <= isoDay(day) && isoDay(day) <= isoDay(s.end_date)) ?? null;
/** A resident is treated inside a stay; someone with no stay at all is a day visitor, any day. */
export const mayTreatOn = (stays: Stay[], day: Date) => stays.length === 0 || stayOn(stays, day) !== null;

export const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  Math.max(aStart, bStart) < Math.min(aEnd, bEnd);

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/**
 * Does this event run on this day? A single date, a date range, or a weekly recurrence, whose range,
 * when it has one, says from when to when: a Monday class until March is not every day until March (#1452).
 */
export const eventHitsDay = (e: Pick<EventRow, 'date' | 'start_date' | 'end_date' | 'recurrence' | 'weekdays'>, day: Date) => {
  if (e.recurrence === 'weekly' && e.weekdays?.length)
    return e.weekdays.includes(WEEKDAYS[day.getUTCDay()]) && (!e.start_date || e.start_date <= day) && (!e.end_date || e.end_date >= day);
  if (e.date && sameDay(e.date, day)) return true;
  if (e.start_date && e.end_date && e.start_date <= day && e.end_date >= day) return true;
  return false;
};

/** On a group's programme, or named on a class, that day (#1452): they have something to do without a treatment. */
export const onOwnClass = (events: RequiredEventRow[], day: Date, stay: { patient_id: string; group_name?: string | null }) =>
  events.some((e) => !e.is_optional && eventHitsDay(e, day) && ((e.patients_scope === 'group' && !!stay.group_name && e.group_name === stay.group_name) || (e.patients_scope === 'custom' && !!e.patient_ids?.includes(stay.patient_id))));

/**
 * Whether an event ties up a given therapist. `staff_scope` decides: "all" is
 * every therapist in the centre, "none" is nobody, anything else means the
 * named ones. A bare `staff_id` with no scope predates the field and counts.
 */
export const eventAppliesToStaff = (e: EventRow, staffId: string) => {
  const scope = e.staff_scope || (e.staff_id ? 'custom' : 'none');
  if (scope === 'all') return true;
  if (scope === 'none') return false;
  return e.staff_id === staffId || (Array.isArray(e.staff_ids) && e.staff_ids.includes(staffId));
};

/**
 * How specific an event's schedule is: a one-off beats a Mondays-only class,
 * which beats something daily. Used to let the Monday havan stand in for the
 * morning prayer without either event having to name the other.
 */
const specificity = (e: EventRow) => {
  if (e.date) return 0;
  if (e.recurrence === 'weekly' && Array.isArray(e.weekdays) && e.weekdays.length > 0) return e.weekdays.length;
  return WEEKDAYS.length + 1;
};

/**
 * The events actually running on a day. Where two overlap in time, the more
 * specific one replaces the other for that day: the centre does not hold the
 * daily morning prayer on the Monday the havan runs over it. A class by day of stay
 * is for some guests only, so it never takes the daily one from the rest.
 */
export const activeEventsOnDay = (events: EventRow[], day: Date): EventRow[] => {
  const onDay = events.filter((e) => eventHitsDay(e, day));
  return onDay.filter((e) => {
    const mine = specificity(e);
    return !onDay.some(
      (other) =>
        other !== e &&
        !other.from_day &&
        specificity(other) < mine &&
        overlaps(toMinutes(e.start_time), toMinutes(e.end_time), toMinutes(other.start_time), toMinutes(other.end_time)),
    );
  });
};

/** The intervals a therapist is tied up in events on this day. */
export const staffEventBusy = (events: EventRow[], staffId: string, day: Date): Busy[] =>
  activeEventsOnDay(events, day)
    .filter((e) => eventAppliesToStaff(e, staffId))
    .map((e) => ({ s: toMinutes(e.start_time), e: toMinutes(e.end_time), label: e.activity_name }));

/** The intervals a room is taken by classes on this day (#1452). */
export const roomEventBusy = (events: EventRow[], roomId: string, day: Date): Busy[] =>
  activeEventsOnDay(events, day)
    .filter((e) => e.room_id === roomId)
    .map((e) => ({ s: toMinutes(e.start_time), e: toMinutes(e.end_time), label: e.activity_name }));

/** The event in the way of a booking, if there is one. */
export const eventBlocking = (events: EventRow[], staffId: string, day: Date, start: number, end: number) =>
  staffEventBusy(events, staffId, day).find((b) => overlaps(b.s, b.e, start, end));

/** Everyone working on a treatment, the lead first. */
export const teamOf = (a: { staff_id: string | null; co_staff_ids?: string[] | null }): string[] =>
  [...new Set([a.staff_id, ...(a.co_staff_ids || [])].filter((id): id is string => Boolean(id)))];

/**
 * Treatments an event would land on: a therapist it ties up is already treating
 * someone then, or its room is in use. The guard refuses a treatment over an event; this is the same
 * rule from the other side, so saving an event cannot double-book anyone.
 */
export const eventClashes = <A extends { room_id?: string | null; staff_id: string | null; co_staff_ids?: string[] | null; scheduled_date: Date; start_time: string; duration_minutes: number | null }>(
  e: EventRow, appts: A[],
): A[] =>
  appts.filter((a) =>
    eventHitsDay(e, a.scheduled_date)
    && ((!!e.room_id && a.room_id === e.room_id) || teamOf(a).some((id) => eventAppliesToStaff(e, id)))
    && overlaps(toMinutes(e.start_time), toMinutes(e.end_time), toMinutes(a.start_time), toMinutes(a.start_time) + (a.duration_minutes || 0)));

export type OffRow = {
  entity_type: string; entity_id: string | null;
  date: Date | null; start_date: Date | null; end_date: Date | null;
  start_time: string | null; end_time: string | null;
  description: string | null;
};

/**
 * The hours a therapist, room, therapy or patient is out on a day. Time off with hours takes only
 * those hours: a therapist two hours late is still in for the afternoon. Time off
 * without hours takes the whole day. The guard and the planner both read this,
 * so what one refuses the other never proposes.
 */
export const offOnDay = (rows: OffRow[], type: 'staff' | 'room' | 'therapy' | 'patient', id: string, day: Date): (Busy & { whole: boolean })[] =>
  rows
    // The centre shut for some hours (#985) is every therapist and room out then, so the guard, the planner and Team all see it.
    .filter((h) => ((h.entity_type === type && h.entity_id === id) || (h.entity_type === 'center' && h.start_time && h.end_time && (type === 'staff' || type === 'room'))) && eventHitsDay(h as unknown as EventRow, day))
    .map((h) => {
      const whole = !h.start_time || !h.end_time;
      return { s: whole ? 0 : toMinutes(h.start_time!), e: whole ? 24 * 60 : toMinutes(h.end_time!), label: h.description || 'time off', whole };
    });

/** How the kitchen and the meals sheet say a guest is out (#695): "AWAY all day" or "AWAY 09:00–13:00", or null. Their meals still count. */
/** A whole day off treatments, set from the patient's card (#1328). The doctor can still be booked. */
export const NO_TREATMENTS = 'No treatments';

export const awayLabel = (rows: OffRow[], patientId: string, day: Date): string | null => {
  // A guest resting (#1328) is in the house and eats; only the treatments stop.
  const off = offOnDay(rows.filter((r) => (r as { description?: string | null }).description !== NO_TREATMENTS), 'patient', patientId, day);
  if (!off.length) return null;
  if (off.some((b) => b.whole)) return 'AWAY all day';
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return `AWAY ${off.sort((a, b) => a.s - b.s).map((b) => `${hm(b.s)}–${hm(b.e)}`).join(', ')}`;
};

/**
 * Every hour a person is not there on a day: leave, plus the hours outside their weekly
 * pattern (#409). The guard refuses both, so the planner must avoid both.
 */
export const staffAwayOnDay = (rows: OffRow[], person: { id: string; weekly_schedule?: unknown }, day: Date): Busy[] => {
  const h = hoursOn(person.weekly_schedule, day);
  const outside = h === null ? [{ s: 0, e: 24 * 60, label: 'day off' }] : h ? [{ s: 0, e: h.s, label: 'not in yet' }, { s: h.e, e: 24 * 60, label: 'gone home' }] : [];
  return [...offOnDay(rows, 'staff', person.id, day), ...outside];
};

/**
 * Why the centre is shut on a day, or null (#393): a weekday unticked in Opening
 * hours, or a centre closed day on the Leave screen. The guard, the scheduler and
 * the next-free-day search all ask this, so none offers what another refuses.
 */
export function centreClosed(settings: { working_days?: string[] } | null | undefined, rows: OffRow[], day: Date): string | null {
  return closureOn(settings, rows, day)?.why ?? null;
}

/** The same question with the closure's own name and row, for the Day screen's "Closed: Dussehra" and the way to edit it (#940). */
export function closureOn(settings: { working_days?: string[] } | null | undefined, rows: (OffRow & { id?: string })[], day: Date): { why: string; name: string | null; id: string | null } | null {
  const weekday = WEEKDAYS[day.getUTCDay()];
  if (settings?.working_days?.length && !settings.working_days.includes(weekday)) {
    const why = `closed on ${weekday[0].toUpperCase()}${weekday.slice(1)}s`;
    return { why, name: why[0].toUpperCase() + why.slice(1), id: null };
  }
  const shut = rows.find((h) => h.entity_type === 'center' && !(h.start_time && h.end_time) && eventHitsDay(h as unknown as EventRow, day));
  return shut ? { why: `closed${shut.description ? ` for ${shut.description}` : ' that day'}`, name: shut.description || null, id: shut.id ?? null } : null;
}

/** The bookings a weekly pattern would leave outside a person's hours (#380), so the Hours page can say so before saving. */
export const outsideHours = <A extends { scheduled_date: Date; start_time: string; duration_minutes: number }>(weekly: unknown, appts: A[]): A[] =>
  appts.filter((a) => {
    const h = hoursOn(weekly, a.scheduled_date);
    if (h === undefined) return false;
    const s = toMinutes(a.start_time);
    return !h || s < h.s || s + a.duration_minutes > h.e;
  });

/** The bookings the centre's own hours leave outside (#1297), so a Settings save that shortens them can say how many. */
export const outsideCentreHours = <A extends { start_time: string; duration_minutes: number }>(open: string, close: string, appts: A[]): A[] =>
  appts.filter((a) => toMinutes(a.start_time) < toMinutes(open) || toMinutes(a.start_time) + a.duration_minutes > toMinutes(close));

/** Who can give a therapy: a consultation is the doctor's and a doctor gives nothing else (#320); anyone else is trained for it, or the centre has not said who is. Someone who does the morning check and has no treatments ticked gives none: a nurse is not booked for a massage. */
export const gives = (s: { role: string; specializations: string[]; morning_check?: boolean }, t: { id: string; is_consultation: boolean }) =>
  s.role === 'doctor' ? t.is_consultation : !t.is_consultation && (s.specializations.length ? s.specializations.includes(t.id) : !s.morning_check);
