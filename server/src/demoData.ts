import { readFileSync } from 'node:fs';
import { Prisma } from '@prisma/client';
import { EXAMPLE, starterHouses } from './catalogueSeed.js';
import { EXAMPLE_KIND, KINDS, setKind, type KindId } from './kinds/index.js';
import { mealLabel, mealOrder } from './dietResolution.js';

/** The example centre's own address and logo: seeded, and taken off again when the centre becomes real (#1412). */
export const EXAMPLE_ADDRESS = 'Near the golf course, Ranikhet, Uttarakhand';
export const exampleLogo = () => `data:image/png;base64,${readFileSync(new URL('../assets/demo-logo.png', import.meta.url)).toString('base64')}`;

/** Nothing was deleted: this centre's data is its own, not the example's. */
export class NotExample extends Error {}

/** What an admin may keep when clearing the demo (#108). Residents and bookings always go. */
export const KEEPABLE = ['therapies', 'rooms', 'team', 'events'] as const;
export type Keep = (typeof KEEPABLE)[number];

/**
 * Deletes the demo, leaving user accounts and settings so the operator stays
 * signed in. Residents, their stays, bookings, diets and printed sheets always
 * go: a booking without its resident is not a state anyone wants. Therapies,
 * rooms, the team (with their leave) and classes and events (with centre
 * holidays) may each be kept to edit rather than retype (#60, #108). Diet plans
 * are never deleted here, and the therapy library brings standard therapies
 * back at any time. Takes a transaction so a test can roll it back.
 */
export async function wipeDemo(tx: Prisma.TransactionClient, keep: Keep[] = []) {
  const kept = (k: Keep) => keep.includes(k);
  // Only the example is ever deleted. The mark goes first, so a second tap or an old tab waits on this row and finds a real centre.
  if (!(await tx.settings.updateMany({ where: { demo_data: true }, data: { demo_data: false } })).count) throw new NotExample();
  const appointments = await tx.appointment.deleteMany({});
  await tx.dietPlanSegment.deleteMany({});
  await tx.dietPlan.deleteMany({});
  await tx.printedSheet.deleteMany({});
  await tx.linkIssue.deleteMany({});
  await tx.timeOff.deleteMany({ where: { entity_type: 'patient' } });
  if (!kept('events')) {
    await tx.programEvent.deleteMany({});
    await tx.timeOff.deleteMany({ where: { entity_type: 'center' } });
  }
  if (!kept('team')) await tx.timeOff.deleteMany({ where: { entity_type: 'staff' } });
  // Kept rooms are the centre's; the example's burst pipe is not (#1412).
  await tx.timeOff.deleteMany({ where: { entity_type: { in: ['room', 'guest_room'] } } });
  await tx.timeOff.deleteMany({ where: { entity_type: 'therapy' } });
  if (kept('events')) await tx.programEvent.updateMany({ data: { patient_ids: [] } });
  await tx.groupHold.deleteMany({});
  await tx.patientStay.deleteMany({});
  // The demo's guest rooms are its own numbering, not the centre's (#456).
  await tx.guestRoom.deleteMany({});
  const patients = await tx.patient.deleteMany({});
  // An event kept may name a room or a person that is going: it loses the name, not the event.
  if (kept('events') && !kept('rooms')) await tx.programEvent.updateMany({ data: { room_id: null } });
  if (kept('events') && !kept('team')) await tx.programEvent.updateMany({ data: { staff_id: null, staff_ids: [] } });
  const therapies = kept('therapies') ? { count: 0 } : await tx.therapy.deleteMany({});
  const rooms = kept('rooms') ? { count: 0 } : await tx.therapyRoom.deleteMany({});
  // A kept therapist's skills pointed at therapies that are going.
  if (kept('team') && !kept('therapies')) await tx.staff.updateMany({ data: { specializations: [] } });
  const staff = kept('team') ? { count: 0 } : await tx.staff.deleteMany({});
  await tx.auditLog.deleteMany({});
  // The demo centre's letterhead is not the real centre's.
  await tx.settings.updateMany({ data: { letterhead: Prisma.DbNull } });
  // An address or logo the admin has already put in their place stays.
  await tx.settings.updateMany({ where: { address: EXAMPLE_ADDRESS }, data: { address: null } });
  await tx.settings.updateMany({ where: { logo: exampleLogo() }, data: { logo: null } });
  return { appointments: appointments.count, patients: patients.count, staff: staff.count, rooms: rooms.count, therapies: therapies.count };
}

/**
 * The example's houses carry its own names; a real centre starts from plain ones (#1418). Only a type
 * nobody has touched is renamed. Never part of wipeDemo: the demo's reset seeds the houses again by name.
 */
export async function plainAccommodation(tx: Prisma.TransactionClient) {
  for (const [name, price_per_day, plain] of starterHouses) {
    if (await tx.accommodationType.findUnique({ where: { name: plain } })) continue;
    await tx.accommodationType.updateMany({ where: { name, price_per_day, notes: EXAMPLE }, data: { name: plain } });
  }
}

export type Mine = { centre_name: string; kind?: KindId; classes?: string[]; team: { name: string; gender: 'male' | 'female'; doctor: boolean }[]; rooms: { id: string; name: string }[]; consult_room: string; therapy_ids: string[]; new_therapies?: string[]; opening_time?: string; closing_time?: string };

/**
 * Make it mine (#729): the example's residents, bookings and team go; the
 * rooms and therapies ticked stay (renamed, the rest switched off, so their
 * amenities and rules come with them); the admin's team replaces the example's.
 * A centre of another kind than the example takes its rooms and therapies from its own
 * list instead, by name (#1453), and nothing of the example's stays.
 */
export async function makeItMine(tx: Prisma.TransactionClient, body: Mine) {
  const kind = body.kind ?? EXAMPLE_KIND, pack = KINDS[kind];
  /** The kind's own room names, to the rooms made from them. */
  const roomOf = new Map<string, string>();
  await wipeDemo(tx, kind === EXAMPLE_KIND ? ['therapies', 'rooms'] : []);
  await setKind(tx, kind);
  if (kind !== EXAMPLE_KIND) {
    const listed = pack.therapies.filter((t) => t.consultation || body.therapy_ids.includes(t.name));
    const made = await Promise.all(listed.map((t) => tx.therapy.create({ data: {
      name: t.name, description: t.description, duration_minutes: t.minutes, staff_required: t.staff, required_amenities: t.amenities, products: t.products,
      requires_gender_match: t.gender, is_consultation: !!t.consultation, once_per_course: !!t.once, is_purification: !!t.purification, before_purification: !!t.before, vitals: t.consultation ? ['bp', 'pulse', 'weight'] : pack.facts.doctor_sees_guests ? ['bp'] : [],
    } })));
    const rooms = await Promise.all(body.rooms.map(async (r) => ({ id: (await tx.therapyRoom.create({ data: { name: r.name, amenities: pack.rooms.find((x) => x.name === r.id)?.amenities ?? [], weekly_schedule: {} } })).id, name: r.name })));
    body.rooms.forEach((r, i) => roomOf.set(r.id, rooms[i].id));
    body = { ...body, rooms, therapy_ids: made.map((t) => t.id) };
  }
  await plainAccommodation(tx);
  // The example's 09:00 to 20:00 on each room would refuse a centre that opens earlier (#1418): empty follows the centre's hours.
  await tx.therapyRoom.updateMany({ data: { weekly_schedule: {} } });
  await tx.therapyRoom.updateMany({ where: { id: { notIn: body.rooms.map((r) => r.id) } }, data: { is_active: false } });
  for (const r of body.rooms) await tx.therapyRoom.update({ where: { id: r.id }, data: { name: r.name, is_active: true } });
  // A doctor sees residents in an OPD room, never a treatment room (#1147): the example's first
  // consultation room becomes it, or one is made, and the other consultation rooms go.
  const consult = await tx.therapy.findFirst({ where: { is_consultation: true } });
  if (consult) {
    const fits = (await tx.therapyRoom.findMany({ orderBy: { name: 'asc' } })).filter((r) => consult.required_amenities.every((a) => r.amenities.includes(a)) && !body.rooms.some((k) => k.id === r.id));
    const opd = fits[0]
      ? await tx.therapyRoom.update({ where: { id: fits[0].id }, data: { name: body.consult_room, is_active: true } })
      : await tx.therapyRoom.create({ data: { name: body.consult_room, amenities: consult.required_amenities, is_active: true, weekly_schedule: {} } });
    await tx.therapyRoom.updateMany({ where: { id: { in: fits.map((r) => r.id).filter((id) => id !== opd.id) } }, data: { is_active: false } });
  }
  // A consultation is how every new resident starts, so it is never switched off.
  // Pasted names the example lacks (#1308): an hour in any room until Therapies says otherwise.
  const added = await Promise.all((body.new_therapies ?? []).map((name) => tx.therapy.create({ data: { name, duration_minutes: 60, required_amenities: [] } })));
  await tx.therapy.updateMany({ where: { id: { notIn: [...body.therapy_ids, ...added.map((t) => t.id)] }, is_consultation: false }, data: { is_active: false } });
  const kept = await tx.therapy.findMany({ where: { is_active: true }, select: { id: true, is_consultation: true } });
  // A therapist's empty list means every therapy, so one added later has someone to give it.
  const skills = (doctor: boolean) => (doctor ? kept.filter((t) => t.is_consultation).map((t) => t.id) : []);
  await tx.staff.createMany({ data: body.team.map((p) => ({ name: p.name, gender: p.gender, role: p.doctor ? 'doctor' : 'therapist', specializations: skills(p.doctor), weekly_schedule: {}, is_active: true })) });
  // The classes and meals ticked, at the hours such a centre keeps, in their room if it was kept. Nobody is named to lead
  // them yet, unless guests share a programme and there is only one teacher.
  const teachers = await tx.staff.findMany({ where: { role: { not: 'doctor' } }, select: { id: true } });
  const only = !pack.facts.own_treatments && teachers.length === 1 ? teachers[0].id : null;
  const isMeal = (name: string) => mealOrder.some((m) => mealLabel[m] === name);
  await tx.programEvent.createMany({ data: pack.classes.filter((c) => body.classes?.includes(c.name)).map((c) => {
    const led = isMeal(c.name) ? null : only;
    return {
      activity_name: c.name, start_time: c.start, end_time: c.end, is_optional: !!c.optional, notes: c.notes ?? '', audience: 'all', patients_scope: 'all',
      staff_scope: led ? 'custom' : 'none', staff_id: led, staff_ids: led ? [led] : [], room_id: roomOf.get(c.room ?? '') ?? null,
      ...(c.stay ? { from_day: c.stay[0], to_day: c.stay[1], weekdays: [] } : { recurrence: 'weekly', weekdays: c.days ?? ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] }),
    };
  }) });
  await tx.settings.update({ where: { id: 'singleton' }, data: { centre_name: body.centre_name, setup_complete: true, ...(body.opening_time && body.closing_time ? { opening_time: body.opening_time, closing_time: body.closing_time, setup_reviewed: ['hours'] } : {}) } });
}
