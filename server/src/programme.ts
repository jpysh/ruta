/**
 * Classes by day of stay: "day 1 arrival talk, last day closing circle". The one place that turns them into
 * ordinary classes with a date and named guests, so every rule, link and sheet reads them as it reads any
 * class. Nothing is stored per guest: a stay that moves or grows needs no repair.
 * docs/design/decisions/2026-12-24-programmes.md
 */
import type { Prisma, PrismaClient, ProgramEvent } from '@prisma/client';

const DAY = 86400000;
type Span = { start_date: Date; end_date: Date };
type StayRow = Span & { patient_id: string; group_name: string | null };
type HoldRow = Span & { group_name: string; keep_until: Date | null };
export type StayDay = { n: number; of: number };

/** Which day of the span this is, or null outside it. */
const dayIn = (s: Span, day: Date): StayDay | null =>
  day < s.start_date || day > s.end_date ? null : { n: Math.round((+day - +s.start_date) / DAY) + 1, of: Math.round((+s.end_date - +s.start_date) / DAY) + 1 };

/** A visit within one day is not a stay: nobody comes for an hour's treatment to be welcomed and sent off. */
const isVisit = (s: StayRow) => +s.start_date === +s.end_date && !s.group_name;

/** 1 is arrival; -1 is the last day, -2 the day before, whatever the stay's length. */
export const dayAt = (n: number, of: number) => (n > 0 ? n : of + 1 + n);
const onDay = (e: { from_day: number | null; to_day: number | null }, d: StayDay) =>
  d.n >= dayAt(e.from_day!, d.of) && d.n <= dayAt(e.to_day ?? e.from_day!, d.of);

/** The date most of them share; the earliest of two as common. */
const usual = (dates: Date[]) => {
  const count = new Map<number, number>();
  for (const d of dates) count.set(+d, (count.get(+d) ?? 0) + 1);
  return new Date([...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]);
};

/** A group that came together counts from its own dates: its held rooms', else those most of its guests share. */
export function groupSpans(stays: StayRow[], holds: HoldRow[]) {
  const spans = new Map<string, Span>();
  for (const h of holds) {
    const s = spans.get(h.group_name) ?? h;
    spans.set(h.group_name, { start_date: h.start_date < s.start_date ? h.start_date : s.start_date, end_date: h.end_date > s.end_date ? h.end_date : s.end_date });
  }
  for (const name of new Set(stays.map((s) => s.group_name))) {
    if (!name || spans.has(name)) continue;
    const theirs = stays.filter((s) => s.group_name === name);
    spans.set(name, { start_date: usual(theirs.map((s) => s.start_date)), end_date: usual(theirs.map((s) => s.end_date)) });
  }
  return spans;
}

export function programme<E extends ProgramEvent>(rows: E[], stays: StayRow[], holds: HoldRow[], from: Date, to?: Date) {
  const spans = groupSpans(stays, holds);
  /** The guest's day in what they follow; null when not in house, or outside their group's dates. */
  const stayDay = (s: StayRow, day: Date) => (dayIn(s, day) && !isVisit(s) ? dayIn((s.group_name && spans.get(s.group_name)) || s, day) : null);
  const byDay = rows.filter((e) => e.from_day);
  if (!byDay.length) return { events: rows, dayOf: () => null };
  const events = rows.filter((e) => !e.from_day);
  const last = [...stays, ...holds].reduce((m, s) => (+s.end_date > m ? +s.end_date : m), 0);
  for (let t = +from; t <= Math.min(last, to ? +to : last); t += DAY) {
    const day = new Date(t);
    const here = stays.flatMap((s) => { const d = stayDay(s, day); return d ? [{ s, d }] : []; });
    // Rooms held before the names arrive: the leader and the room are needed all the same. A tentative hold takes neither.
    const coming = holds.filter((h) => !h.keep_until).flatMap((h) => { const d = dayIn(spans.get(h.group_name)!, day); return d ? [{ name: h.group_name, d }] : []; });
    for (const e of byDay) {
      const inGroup = (name: string | null) => e.patients_scope !== 'group' || (!!name && name === e.group_name);
      const ids = [...new Set(here.filter(({ s, d }) => onDay(e, d) && inGroup(s.group_name) && (e.patients_scope !== 'custom' || e.patient_ids.includes(s.patient_id))).map(({ s }) => s.patient_id))];
      if (!ids.length && !(e.patients_scope !== 'custom' && coming.some((g) => onDay(e, g.d) && inGroup(g.name)))) continue;
      events.push({ ...e, date: day, start_date: null, end_date: null, recurrence: null, weekdays: [], patients_scope: e.patients_scope === 'none' ? 'none' : 'custom', patient_ids: ids });
    }
  }
  const dayOf = (patientId: string, day: Date): StayDay | null => {
    const s = stays.find((x) => x.patient_id === patientId && dayIn(x, day));
    // Said only to those who follow such classes: one group's week does not number everybody else's days.
    return s && byDay.some((e) => (e.patients_scope === 'group' ? !!s.group_name && s.group_name === e.group_name : e.patients_scope !== 'custom' || e.patient_ids.includes(patientId))) ? stayDay(s, day) : null;
  };
  return { events, dayOf };
}

/**
 * The centre's classes from a day on, or between two, those by day of stay given their dates and guests.
 * Everything that asks what runs on a day reads this, never the table. `rows` asks about classes not yet saved.
 */
export async function loadProgramme(db: PrismaClient | Prisma.TransactionClient, from: Date, to?: Date, rows?: ProgramEvent[]) {
  const all = rows ?? (await db.programEvent.findMany());
  // A centre without such a class reads nothing more than before.
  if (!all.some((e) => e.from_day)) return programme(all, [], [], from, to);
  const within = { end_date: { gte: from }, ...(to ? { start_date: { lte: to } } : {}) };
  const [inHouse, holds] = await Promise.all([db.patientStay.findMany({ where: within }), db.groupHold.findMany({ where: within })]);
  // Someone of the group who has left already still counts towards the dates most of it shares.
  const names = [...new Set(inHouse.flatMap((s) => (s.group_name ? [s.group_name] : [])))];
  const left = names.length ? await db.patientStay.findMany({ where: { group_name: { in: names }, end_date: { lt: from } } }) : [];
  const same = left.filter((l) => inHouse.some((s) => s.group_name === l.group_name && s.start_date <= l.end_date && s.end_date >= l.start_date));
  return programme(all, [...inHouse, ...same], holds, from, to);
}
export const loadEvents = async (db: PrismaClient | Prisma.TransactionClient, from: Date, to?: Date) => (await loadProgramme(db, from, to)).events;
