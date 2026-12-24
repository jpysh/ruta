/**
 * One resident's day, for the resident card (#63, docs/design/DESIGN.md): the
 * stay it falls in, today's treatments, the week ahead (#350), and what they eat today with the plan
 * it comes from. Meals resolve through the same code as the day sheet, so the
 * card and the notice board cannot disagree.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { loadDietsForDay, mealLabel, mealOrder } from './dietResolution.js';
import { awayLabel, centreClock, startedBefore, toMinutes, NO_TREATMENTS } from './availability.js';
import { dischargeOf } from './discharge.js';
import { checksOf, checkText } from './morningCheck.js';
import { givenOfPlan } from './given.js';
import { formCDue, isForeign } from './attention.js';

const DAY_MS = 86400000;

/** What therapists recorded after a treatment, newest three, so the doctor reads them without opening each treatment (#508, #530). */
export async function lastReadings(patientId: string, day: Date, prisma: PrismaClient) {
  const recorded = await prisma.appointment.findMany({ where: { patient_id: patientId, scheduled_date: { lte: day }, status: { not: 'cancelled' }, NOT: { record: { equals: Prisma.DbNull } } }, orderBy: [{ scheduled_date: 'desc' }, { start_time: 'desc' }], select: { scheduled_date: true, record: true }, take: 30 });
  const checks = (await checksOf([patientId], prisma, { until: day.toISOString().slice(0, 10), take: 3 })).map((c) => ({ date: c.date, text: checkText(c) }));
  const treated = recorded.flatMap((a) => {
    const v = ((a.record as { vitals?: Record<string, string> } | null)?.vitals) || {};
    const text = Object.entries(v).filter(([, x]) => String(x).trim()).map(([k, x]) => `${k.length <= 3 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1)} ${String(x).trim()}`).join(', ');
    return text ? [{ date: a.scheduled_date.toISOString().slice(0, 10), text }] : [];
  }).slice(0, 3);
  // The morning check with them, the newest day first (#1453).
  return [...checks, ...treated].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
}

/** The therapist who has given most of this stay's treatments, offered as their preferred one (#1077); three at least, so one booking is no pattern. */
async function mostBooked(patientId: string, from: Date, prisma: PrismaClient) {
  const rows = await prisma.appointment.groupBy({ by: ['staff_id'], where: { patient_id: patientId, scheduled_date: { gte: from }, status: { notIn: ['cancelled', 'no_show'] }, staff_id: { not: null }, Therapy: { is_consultation: false } }, _count: true });
  const top = rows.sort((a, b) => b._count - a._count)[0];
  return top && top._count >= 3 ? top.staff_id : null;
}

export async function residentDay(patientId: string, date: string, prisma: PrismaClient) {
  const day = new Date(`${date}T00:00:00.000Z`);
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) return null;
  const stay = await prisma.patientStay.findFirst({ where: { patient_id: patientId, start_date: { lte: day }, end_date: { gte: day } } });
  // A guest whose stay starts later has the card of that stay: what it needs before they arrive (#495).
  const comingStay = stay ? null : await prisma.patientStay.findFirst({ where: { patient_id: patientId, start_date: { gt: day } }, orderBy: { start_date: 'asc' } });
  // Their week and diet are read from the arrival day, so the course just booked can be checked (#1068).
  const from = comingStay?.start_date ?? day;
  // Seven days on: the weekly doctor review plans about that far ahead (#348).
  const weekEnd = new Date(from.getTime() + 6 * DAY_MS);
  const [ahead, diets] = await Promise.all([
    // A no-show stays on the card, marked; a cancellation does not.
    prisma.appointment.findMany({
      where: { patient_id: patientId, scheduled_date: { gte: day, lte: weekEnd }, status: { not: 'cancelled' } },
      orderBy: [{ scheduled_date: 'asc' }, { start_time: 'asc' }],
      include: { Therapy: { select: { name: true, is_consultation: true } }, Room: { select: { name: true } } },
    }),
    loadDietsForDay(from, prisma),
  ]);
  // The doctor's side of the card (#219): the last consultation before today,
  // the next one from today, and the plan the last one left.
  const consult = { patient_id: patientId, status: { notIn: ['cancelled', 'no_show'] as ('cancelled' | 'no_show')[] }, Therapy: { is_consultation: true } };
  const include = { Staff: { select: { name: true } } };
  // Split at the centre's clock, so this morning's consultation is the last one by the afternoon.
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
  const cut = startedBefore(centreClock(settings?.timezone || 'Asia/Kolkata'), day);
  const visits = await prisma.appointment.findMany({ where: consult, orderBy: [{ scheduled_date: 'asc' }, { start_time: 'asc' }], include });
  const held = (a: (typeof visits)[number]) => {
    const d = a.scheduled_date.toISOString().slice(0, 10);
    return d < date || (d === date && toMinutes(a.start_time) + a.duration_minutes <= cut);
  };
  const past = visits.filter(held);
  const last = past[past.length - 1] ?? null;
  const next = visits.find((a) => !held(a)) ?? null;
  const appts = ahead.filter((a) => a.scheduled_date.getTime() === day.getTime());
  // The days the stay covers, each with what is booked, so an empty one shows (#350).
  // Not staying, there is nothing to book and no week to show (#437).
  const up = stay ?? comingStay;
  const lastDay = up ? (up.end_date < weekEnd ? up.end_date : weekEnd) : new Date(day.getTime() - DAY_MS);
  const week = [];
  for (let t = from.getTime(); t <= lastDay.getTime(); t += DAY_MS) {
    const iso = new Date(t).toISOString().slice(0, 10);
    week.push({ date: iso, treatments: ahead.filter((a) => a.scheduled_date.getTime() === t).map((a) => ({ id: a.id, start_time: a.start_time, therapy_name: a.Therapy.name, consultation: a.Therapy.is_consultation, status: a.status })) });
  }
  const readings = await lastReadings(patientId, day, prisma);
  const visit = (a: (typeof visits)[number] | null) => a && { id: a.id, date: a.scheduled_date.toISOString().slice(0, 10), start_time: a.start_time, doctor: a.Staff?.name ?? null, note: a.notes };
  const team = [...new Set(appts.flatMap((a) => [a.staff_id, ...a.co_staff_ids]).filter((x): x is string => Boolean(x)))];
  const names = new Map((await prisma.staff.findMany({ where: { id: { in: team } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
  const diet = diets.dietFor(patient, ahead.some((a) => a.scheduled_date.getTime() === from.getTime() && a.status !== 'no_show'));
  // The plan that takes over later in the stay, so the Diet row can say "then X from 5 Oct".
  const nextSeg = up ? await prisma.dietPlanSegment.findFirst({ where: { patient_id: patientId, start_date: { gt: from, lte: up.end_date } }, orderBy: { start_date: 'asc' }, include: { Template: { select: { name: true } } } }) : null;
  // A plan with steps gives way to the everyday one by itself, so the row says that too when nothing else comes first.
  const everydayNext = up ? diets.everydayNext(patientId) : null;
  const dietNext = nextSeg && !(everydayNext && everydayNext.from < nextSeg.start_date) ? { from: nextSeg.start_date, name: nextSeg.Template?.name || nextSeg.template_label || 'Own plan' }
    : everydayNext && up && everydayNext.from <= up.end_date ? everydayNext : null;
  const [pack, house, discharge] = up ? await Promise.all([
    up.package_id ? prisma.package.findUnique({ where: { id: up.package_id } }) : null,
    up.accommodation_id ? prisma.accommodationType.findUnique({ where: { id: up.accommodation_id } }) : null,
    dischargeOf(up.id, prisma),
  ]) : [null, null, null];
  const room = up?.guest_room_id ? await prisma.guestRoom.findUnique({ where: { id: up.guest_room_id }, select: { id: true, name: true } }) : null;
  // A past guest (#437): when they left and on what package, so New stay starts from it.
  // One already coming is not a past guest.
  const before = up ? null : await prisma.patientStay.findFirst({ where: { patient_id: patientId, end_date: { lt: day } }, orderBy: { end_date: 'desc' } });
  const beforePack = before?.package_id ? await prisma.package.findUnique({ where: { id: before.package_id } }) : null;
  // The follow-up the last discharge asked for (#487), on the card of a guest who has left.
  const ended = await prisma.patientStay.findFirst({ where: { patient_id: patientId, end_date: { lte: day } }, orderBy: { end_date: 'desc' } });
  const told = (stay ?? ended)?.feedback as { rating: string; note: string } | null | undefined;
  const fuDate = (ended?.discharge as { follow_up_date?: string } | null)?.follow_up_date;
  const follow_up = ended && fuDate ? { stay_id: ended.id, due: fuDate, phone: patient.phone ?? null, centre: settings?.centre_name ?? '', done: ended.follow_up_done ? centreClock(settings?.timezone || 'Asia/Kolkata', ended.follow_up_done).date : null } : null;
  const shape = (s: NonNullable<typeof up>) => ({
    id: s.id,
    start_date: s.start_date.toISOString().slice(0, 10),
    end_date: s.end_date.toISOString().slice(0, 10),
    day: Math.round((day.getTime() - s.start_date.getTime()) / DAY_MS) + 1,
    days: Math.round((s.end_date.getTime() - s.start_date.getTime()) / DAY_MS) + 1,
    vitals: s.vitals, concerns: s.concerns, tests: s.tests, on_site: s.on_site, whole_room: s.whole_room, leaving_time: s.leaving_time, arriving_time: s.arriving_time,
    package: pack && { id: pack.id, name: pack.name, days: pack.days, price: pack.price },
    accommodation: house && { id: house.id, name: house.name, price_per_day: house.price_per_day, room },
    discharge: discharge?.ready ?? null,
  });
  return {
    follow_up,
    preferred_staff_id: patient.preferred_staff_id ?? null,
    suggested_staff_id: patient.preferred_staff_id || !stay ? null : await mostBooked(patientId, stay.start_date, prisma),
    passport_photo: (await prisma.patientPhoto.findUnique({ where: { patient_id: patientId }, select: { updated_at: true } }))?.updated_at.toISOString() ?? null,
    face_photo: (await prisma.patientFace.findUnique({ where: { patient_id: patientId }, select: { updated_at: true } }))?.updated_at.toISOString() ?? null,
    feedback: told ? { rating: told.rating, note: told.note } : null,
    readings,
    away: awayLabel(await prisma.timeOff.findMany({ where: { entity_type: 'patient', entity_id: patientId } }), patientId, day),
    // Days off treatments from here on (#1328); deleting the row is the undo.
    rest: (await prisma.timeOff.findMany({ where: { entity_type: 'patient', entity_id: patientId, description: NO_TREATMENTS, date: { gte: day } }, select: { id: true, date: true }, orderBy: { date: 'asc' } })).map((r) => ({ id: r.id, date: r.date!.toISOString().slice(0, 10) })),
    id: patient.id,
    name: patient.name,
    archived: !!patient.archived_at,
    stay: stay && shape(stay),
    coming: comingStay && shape(comingStay),
    treatments: appts.map(({ Therapy, Room, ...a }) => ({
      ...a,
      therapy_name: Therapy.name,
      consultation: Therapy.is_consultation,
      room_name: Room?.name ?? null,
      staff_names: [a.staff_id, ...a.co_staff_ids].filter((x): x is string => Boolean(x)).map((id) => names.get(id) || ''),
    })),
    week,
    // What the FRRO site asks for, in its order, so each can be copied across (#415).
    form_c: up && up.on_site && isForeign(patient.country) ? {
      due: formCDue(up.start_date), filed: up.form_c_filed ? centreClock(settings?.timezone || 'Asia/Kolkata', up.form_c_filed).date : null,
      fields: [
        ['Name', patient.name], ['Gender', patient.gender[0].toUpperCase() + patient.gender.slice(1)], ['Date of birth', patient.date_of_birth?.toISOString().slice(0, 10) ?? ''],
        ['Nationality', patient.country ?? ''], ['Passport', patient.id_number ?? ''], ['Passport valid until', patient.passport_valid_until ?? ''], ['Visa number', patient.visa_number ?? ''],
        ['Visa valid until', patient.visa_valid_until ?? ''], ['Arrived', up.start_date.toISOString().slice(0, 10)],
        ['Leaving', up.end_date.toISOString().slice(0, 10)], ['Address at home', patient.address ?? ''], ['Phone', patient.phone ?? ''],
      ],
    } : null,
    last_stay: before && { end_date: before.end_date.toISOString().slice(0, 10), package: beforePack && { id: beforePack.id, name: beforePack.name, days: beforePack.days, price: beforePack.price } },
    own_treatments: settings?.own_treatments !== false,
    // Each therapy a plan promised this stay, for a centre whose guests have their own treatments.
    given: up && settings?.own_treatments !== false ? await givenOfPlan(patientId, up, centreClock(settings?.timezone || 'Asia/Kolkata').date, prisma) : [],
    doctor_sees_guests: settings?.doctor_sees_guests !== false,
    doctor_plan: patient.doctor_plan,
    treatment_limits: patient.treatment_limits,
    last_consultation: visit(last),
    next_consultation: visit(next),
    plan_name: diet.planName,
    diet_next: dietNext && { from: dietNext.from.toISOString().slice(0, 10), name: dietNext.name },
    meals: mealOrder.filter((m) => diet.meals[m]).map((m) => ({ meal: mealLabel[m], text: diet.meals[m]! })),
  };
}
