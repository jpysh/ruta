/**
 * A group's own timetable, and copying it from an earlier group. Classes are kept by day of stay, so an earlier
 * group's week falls on the new group's dates by itself (programme.ts). What is decided here is whether each class's
 * leader and room are free on those days: one that is not is left off and said, never double-booked.
 * docs/design/decisions/2026-12-24-group-timetable.md
 */
import type { Prisma, PrismaClient, ProgramEvent } from '@prisma/client';
import { HAPPENING } from './appointmentGuard.js';
import { eventClashes, hoursOn, offOnDay, overlaps, roomEventBusy, staffEventBusy, toMinutes, type EventRow } from './availability.js';
import { dayAt, groupSpans, loadEvents } from './programme.js';

type Db = PrismaClient | Prisma.TransactionClient;
const DAY = 86400000;
export type GroupClass = { activity_name: string; start_time: string; end_time: string; is_optional: boolean; from_day: number; to_day: number; staff_ids: string[]; room_id: string | null; notes: string | null; required_amenities: string[] };
/** `without`: who or what was left off, and why. `off`: who is kept but has a day off among them, which is not a double booking. `skip`: why the class cannot come at all. */
export type Fitted = GroupClass & { leader: string | null; room: string | null; without: string[]; off: string[]; skip: string | null };

export const row = (group_name: string, c: GroupClass) => ({
  activity_name: c.activity_name, start_time: c.start_time, end_time: c.end_time, is_optional: c.is_optional, from_day: c.from_day, to_day: c.to_day,
  room_id: c.room_id, staff_id: c.staff_ids[0] ?? null, staff_ids: c.staff_ids, staff_scope: c.staff_ids.length ? 'custom' : 'none', notes: c.notes, required_amenities: c.required_amenities,
  patients_scope: 'group', group_name, date: null, start_date: null, end_date: null, recurrence: null, weekdays: [], patient_ids: [],
});

/** The dates the group's days are counted from, or null when nobody by that name is booked from today. */
async function datesOf(db: Db, name: string, today: Date) {
  const where = { group_name: name, end_date: { gte: today } };
  const [stays, holds] = await Promise.all([db.patientStay.findMany({ where }), db.groupHold.findMany({ where })]);
  return groupSpans(stays, holds).get(name) ?? null;
}

const said = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');

/** Each class on the group's dates, keeping the leader and room only where nothing else has them on any day it runs. Null: no such group. */
export async function fit(db: Db, group: string, classes: GroupClass[], today: Date, except: string[] = []): Promise<Fitted[] | null> {
  const span = await datesOf(db, group, today);
  if (!span) return null;
  const of = Math.round((+span.end_date - +span.start_date) / DAY) + 1;
  const within = { gte: span.start_date > today ? span.start_date : today, lte: span.end_date };
  const [loaded, appts, off, staff, rooms] = await Promise.all([
    loadEvents(db, within.gte, within.lte), db.appointment.findMany({ where: { scheduled_date: within, ...HAPPENING } }),
    db.timeOff.findMany(), db.staff.findMany(), db.therapyRoom.findMany(),
  ]);
  const events = loaded.filter((e) => !except.includes(e.id)) as EventRow[];
  const names = (c: GroupClass) => ({ leader: staff.filter((x) => c.staff_ids.includes(x.id)).map((x) => x.name).join(', ') || null, room: rooms.find((x) => x.id === c.room_id)?.name ?? null });
  return classes.map((c) => {
    const [first, last] = [Math.max(1, dayAt(c.from_day, of)), Math.min(of, dayAt(c.to_day, of))];
    if (first > last) return { ...c, ...names(c), without: [], off: [], skip: `the group stays ${of} days` };
    const days = Array.from({ length: last - first + 1 }, (_, i) => new Date(+span.start_date + (first - 1 + i) * DAY)).filter((d) => d >= within.gte);
    const [s, e] = [toMinutes(c.start_time), toMinutes(c.end_time)];
    const why = (type: 'staff' | 'room', id: string): { no?: string; off?: string } => {
      const them = type === 'staff' ? staff.find((x) => x.id === id) : rooms.find((x) => x.id === id);
      if (!them?.is_active) return { no: `${them?.name ?? (type === 'staff' ? 'Whoever led it' : 'Its room')} is no longer ${type === 'staff' ? 'in the team' : 'in use'}` };
      const line = (on: { day: Date; what: string }[]) => (on.length ? `${them.name} ${on[0].what} on ${said(on[0].day)}${on.length > 1 ? ` and ${on.length - 1} more ${on.length === 2 ? 'day' : 'days'}` : ''}` : undefined);
      const away = days.filter((day) => hoursOn(them.weekly_schedule, day) === null || offOnDay(off, type, id, day).some((b) => overlaps(b.s, b.e, s, e))).map((day) => ({ day, what: type === 'staff' ? 'is off' : 'is not open' }));
      if (away.length && away.length === days.length) return { no: line(away) };
      const on = days.flatMap((day) => {
        const busy = (type === 'staff' ? staffEventBusy : roomEventBusy)(events, id, day).find((b) => overlaps(b.s, b.e, s, e));
        if (busy) return [{ day, what: `has ${busy.label}` }];
        const probe = { ...row(group, { ...c, staff_ids: type === 'staff' ? [id] : [], room_id: type === 'room' ? id : null }), date: day } as unknown as EventRow;
        return eventClashes(probe, appts).length ? [{ day, what: 'has a treatment' }] : [];
      });
      return { no: line(on), off: line(away) };
    };
    const leaders = c.staff_ids.map((id) => ({ id, ...why('staff', id) }));
    const room = c.room_id ? why('room', c.room_id) : {};
    const kept = { ...c, staff_ids: leaders.filter((l) => !l.no).map((l) => l.id), room_id: room.no ? null : c.room_id };
    // The next class is held against this one too: a shorter stay can bring two of them onto one day.
    for (const date of days) events.push({ ...row(group, kept), date, id: 'new' } as unknown as EventRow);
    return { ...kept, ...names(kept), without: [...leaders, room].flatMap((x) => x.no ?? []), off: [...leaders, room].flatMap((x) => (!x.no && x.off) || []), skip: null };
  });
}

/** A stored class as one by day of stay. One that ran every day of the group's dates (before days were kept) is day 1 to the last. */
const asClass = (e: ProgramEvent): GroupClass & { skip: string | null } => ({
  activity_name: e.activity_name, start_time: e.start_time, end_time: e.end_time, is_optional: e.is_optional, from_day: e.from_day ?? 1, to_day: e.from_day ? e.to_day ?? e.from_day : -1,
  staff_ids: e.staff_ids.length ? e.staff_ids : e.staff_id ? [e.staff_id] : [], room_id: e.room_id, notes: e.notes, required_amenities: e.required_amenities,
  skip: !e.from_day && (e.date || e.weekdays.length || !e.start_date) ? 'it was kept by date, so add it by hand' : null,
});
const place = (n: number) => (n > 0 ? n : 1000 + n);

/** What copying `from`'s timetable to `to` gives: everything on the new group's dates, what already is there left out. */
export async function copied(db: Db, from: string, to: string, today: Date): Promise<Fitted[] | null> {
  const [theirs, ours] = await Promise.all([from, to].map((group_name) => db.programEvent.findMany({ where: { patients_scope: 'group', group_name } })));
  const same = (a: GroupClass, b: GroupClass) => a.activity_name === b.activity_name && a.start_time === b.start_time && a.from_day === b.from_day;
  const all = theirs.map(asClass).sort((a, b) => place(a.from_day) - place(b.from_day) || a.start_time.localeCompare(b.start_time));
  const news = all.filter((c) => !c.skip && !ours.some((o) => same(asClass(o), c)));
  const fitted = await fit(db, to, news.map(({ skip: _skip, ...c }) => c), today);
  return fitted && [...fitted, ...all.filter((c) => c.skip).map((c) => ({ ...c, leader: null, room: null, without: [], off: [] }))];
}

/** After a group's dates move: each of its classes whose leader or room is now taken. Said only; no class is changed. */
export async function taken(db: Db, group: string, today: Date) {
  const rows = await db.programEvent.findMany({ where: { patients_scope: 'group', group_name: group }, orderBy: { start_time: 'asc' } });
  const mine = rows.map((e) => ({ e, c: asClass(e) })).filter((x) => !x.c.skip);
  // All set aside, then held again one by one: a class must not find itself in the way.
  const fitted = await fit(db, group, mine.map((x) => x.c), today, mine.map((x) => x.e.id));
  return (fitted ?? []).flatMap((f, i) => {
    const why = [...f.without, ...f.off];
    return why.length ? [{ id: mine[i].e.id, activity_name: f.activity_name, start_time: f.start_time, end_time: f.end_time, why, without: f.without }] : [];
  });
}

/** Groups with a timetable to copy, the latest to have come first. */
export async function earlier(db: Db, not: string, today: Date) {
  const rows = await db.programEvent.groupBy({ by: ['group_name'], where: { patients_scope: 'group', group_name: { not } }, _count: true });
  const names = rows.flatMap((r) => (r.group_name && r.group_name !== not ? [r.group_name] : []));
  const [stays, holds] = await Promise.all([db.patientStay.findMany({ where: { group_name: { in: names } } }), db.groupHold.findMany({ where: { group_name: { in: names } } })]);
  const spans = groupSpans(stays, holds);
  const ago = (d?: Date) => (d ? Math.abs(+today - +d) + (d > today ? 1e15 : 0) : 2e15);
  return names.map((name) => ({ name, start_date: spans.get(name)?.start_date, end_date: spans.get(name)?.end_date, classes: rows.find((r) => r.group_name === name)!._count }))
    .sort((a, b) => ago(a.start_date) - ago(b.start_date))
    .map((g) => ({ ...g, start_date: g.start_date?.toISOString().slice(0, 10) ?? null, end_date: g.end_date?.toISOString().slice(0, 10) ?? null }));
}
