/**
 * The discharge summary (#194), modelled on the report a real centre hands a
 * resident. What the doctor or admin writes lives as one JSON object on the
 * stay; everything the app already knows (name, dates, treatments day by day,
 * BP from the treatment records) is read fresh when the summary is built, so
 * the two cannot drift.
 */
import { kindOf } from './kinds/index.js';
import { z } from 'zod';
import { Prisma, type PrismaClient } from '@prisma/client';
import { centreClock, centreClosed } from './availability.js';
import { checksOf } from './morningCheck.js';

const DAY_MS = 86400000;
const line = z.string().trim().max(200).default('');
const para = z.string().trim().max(2000).default('');

export const medSchema = z.object({
  name: z.string().trim().min(1).max(120),
  dose: z.string().trim().max(40).default(''),     // "1-X-1", "10 ml twice"
  timing: z.string().trim().max(60).default(''),   // "after food"
  from: z.string().trim().max(20).default(''),     // a date, or empty for the whole period
  days: z.string().trim().max(20).default(''),
});
export type Med = z.infer<typeof medSchema>;

export const dischargeSchema = z.object({
  admitted_time: line, discharged_time: line,
  registration_no: line, address: line, country: line, passport: line,
  payment_amount: line, payment_mode: line, payment_date: line,
  weight: line, bp: line, bowel: line, appetite: line, sleep: line, menstrual: line, dosha: line,
  discharge_type: line, condition: para, diagnosis: para, reason: para, investigations: para,
  meds_stay: z.array(medSchema).max(30).default([]),
  meds_home: z.array(medSchema).max(30).default([]),
  meds_home_for: line,
  instructions: para, follow_up: para,
  /** The day the doctor wants to hear from them (#487); What needs you raises it then. */
  follow_up_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).default(''), urgent_when: para, urgent_how: para,
  doctor_id: z.string().uuid().nullable().default(null),
  signed_at: line,
});
export type Discharge = z.infer<typeof dischargeSchema> & { no: string; final: boolean };

/** Printed on every sheet, so an address that is not one is refused rather than printed. */
const email = z.string().trim().max(200).refine((v) => !v || z.email().safeParse(v).success, 'Enter a valid email address, such as care@yourcentre.in.').default('');
/** Shown to guests as text and perhaps a link: a bare domain is fine, any scheme but http(s) is not (javascript:, data:). */
const website = z.string().trim().max(200).refine(
  (v) => !v || (!/\s/.test(v) && (/^https?:\/\/\S+$/i.test(v) || !/^[a-z][a-z0-9+.-]*:/i.test(v))),
  'Website must start with http:// or https://, or be just the address, like yourcentre.in.',
).default('');

export const letterheadSchema = z.object({
  seal_logo: z.string().max(1_400_000).refine((v) => !v || v.startsWith('data:image/'), 'Seal must be an image').default(''),
  name_local: line, registration_line: line, accreditation_line: line,
  phones: line, email: email, website: website, footer_line: z.string().trim().max(300).default(''),
  // {YYYY} is the year of discharge, {N} counts discharges.
  discharge_format: z.string().trim().max(40).default('DS/{YYYY}/{N}'),
});
export type Letterhead = z.infer<typeof letterheadSchema>;
export const letterheadOf = (json: unknown): Letterhead => letterheadSchema.parse(json ?? {});

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const readingIn = (record: unknown, key: 'bp' | 'weight') => ((record || {}) as { vitals?: { bp?: string; weight?: string } }).vitals?.[key]?.trim() || '';

/** The first free-text reading on arrival looks like "BP 130/85, pulse 72, weight 68 kg". */
const fromVitals = (vitals: string | null, key: 'bp' | 'weight') => {
  const m = key === 'bp' ? vitals?.match(/BP\s*([\d/]+)/i) : vitals?.match(/weight\s*([\d.]+\s*kg)/i);
  return m?.[1] || '';
};

/** Everything the summary needs, the stored draft filled in with what the app knows. */
export async function dischargeOf(stayId: string, prisma: PrismaClient, now = new Date()) {
  const stay = await prisma.patientStay.findUnique({ where: { id: stayId }, include: { Patient: true } });
  if (!stay) return null;
  const appts = await prisma.appointment.findMany({
    where: { patient_id: stay.patient_id, scheduled_date: { gte: stay.start_date, lte: stay.end_date }, status: { notIn: ['cancelled', 'no_show'] } },
    orderBy: [{ scheduled_date: 'asc' }, { start_time: 'asc' }],
    include: { Therapy: { select: { name: true, is_consultation: true } } },
  });
  const days = Math.round((stay.end_date.getTime() - stay.start_date.getTime()) / DAY_MS) + 1;
  // A day with nothing given is not always a rest day: the centre was shut, or they did not come (#1077).
  const [settingsRow, closures, dropped] = await Promise.all([
    prisma.settings.findUnique({ where: { id: 'singleton' } }),
    prisma.timeOff.findMany({ where: { entity_type: 'center' } }),
    prisma.appointment.findMany({ where: { patient_id: stay.patient_id, scheduled_date: { gte: stay.start_date, lte: stay.end_date }, status: { in: ['no_show', 'cancelled'] } }, select: { scheduled_date: true, status: true } }),
  ]);
  const clock = centreClock(settingsRow?.timezone || 'Asia/Kolkata', now);
  const table = Array.from({ length: days }, (_, i) => {
    const date = ymd(new Date(stay.start_date.getTime() + i * DAY_MS));
    const those = appts.filter((a) => ymd(a.scheduled_date) === date);
    return {
      date, day: i + 1,
      /** Not come yet by the centre's clock: the paper is signed, so it never lists a treatment ahead as given. */
      ahead: date > clock.date,
      items: those.map((a) => ({ name: a.Therapy.name, consultation: a.Therapy.is_consultation })),
      bp: those.map((a) => readingIn(a.record, 'bp')).filter(Boolean).pop() || '',
      note: those.length ? '' : centreClosed(settingsRow, closures, new Date(`${date}T00:00:00Z`)) ? 'Centre closed' : dropped.some((a) => a.status === 'no_show' && ymd(a.scheduled_date) === date) ? 'Did not come' : '',
      /** Nothing was given, missed or called off: the only days the paper may draw as one row. */
      plain: !those.length && !dropped.some((a) => ymd(a.scheduled_date) === date),
    };
  });
  const consultations = appts.filter((a) => a.Therapy.is_consultation);
  const stored = (stay.discharge || {}) as Partial<Discharge>;
  // A paper that is signed must not carry a time nobody recorded: the real time of leaving is
  // the centre's clock when the draft is made on the leaving day, otherwise left for the doctor.
  const leavingNow = ymd(stay.end_date) === clock.date;

  // The newest reading inside the stay, whether it was taken at a treatment or on the morning check; else the one on arrival.
  const checks = (await checksOf([stay.patient_id], prisma, { until: ymd(stay.end_date) })).filter((c) => c.date >= ymd(stay.start_date));
  const newest = (key: 'bp' | 'weight') => [
    ...appts.map((a) => ({ at: `${ymd(a.scheduled_date)} ${a.start_time}`, value: readingIn(a.record, key) })),
    ...checks.map((c) => ({ at: `${c.date} ${centreClock(settingsRow?.timezone || 'Asia/Kolkata', c.timestamp).time}`, value: c.readings[key]?.trim() || '' })),
  ].filter((r) => r.value).sort((a, b) => a.at.localeCompare(b.at)).pop()?.value || '';
  const weighed = newest('weight');
  const bp = newest('bp') || fromVitals(stay.vitals, 'bp');
  const weight = weighed ? (/kg/i.test(weighed) ? weighed : `${weighed} kg`) : fromVitals(stay.vitals, 'weight');
  const draft: Discharge = {
    ...dischargeSchema.parse({
      discharged_time: leavingNow ? clock.time : '',
      bp, weight,
      discharge_type: 'Normal',
      condition: '',
      reason: stay.concerns || '',
      investigations: stay.tests || '',
      instructions: '',
      doctor_id: consultations[consultations.length - 1]?.staff_id ?? null,
      signed_at: `${ymd(stay.end_date)}${leavingNow ? ` ${clock.time}` : ''}`,
    }),
    no: '', final: false,
    ...stored,
  };
  // What the card already holds fills the summary, so a phone number typed there is not typed twice.
  // An empty stored line is not a decision: it was saved before the card knew.
  const p0 = stay.Patient;
  draft.address = stored.address || p0.address || '';
  draft.country = stored.country || p0.country || '';
  draft.passport = stored.passport || p0.id_number || '';
  draft.registration_no = stored.registration_no || p0.registration_number || '';
  // A final summary stays as the centre left it.
  if (!stored.final) { draft.bp = stored.bp || bp; draft.weight = stored.weight || weight; }
  const doctor = draft.doctor_id ? await prisma.staff.findUnique({ where: { id: draft.doctor_id }, select: { id: true, name: true, qualification: true, reg_no: true, signature: true, phone: true } }) : null;
  const p = stay.Patient;
  const age = p.date_of_birth ? Math.floor((stay.end_date.getTime() - p.date_of_birth.getTime()) / (365.25 * DAY_MS)) : null;
  const ready = readiness(draft, p, !!doctor);
  return {
    ready,
    /** The dosha line is for a centre that works with it, or a summary that already has one (#1453). */
    dosha: kindOf(settingsRow?.centre_kind).purification || !!draft.dosha,
    stay_id: stay.id, patient_id: p.id, saved: !!stay.discharge,
    name: p.name, gender: p.gender, age, phone: p.phone, email: p.email,
    from: ymd(stay.start_date), to: ymd(stay.end_date), days,
    table, draft, doctor,
    /** The card's Medication line (#524), offered once as a first row so it is not typed again. */
    card_medication: (p.medication || '').trim().slice(0, 120),
  };
}
export type DischargeView = NonNullable<Awaited<ReturnType<typeof dischargeOf>>>;

/**
 * Saves what the doctor or admin wrote. The number is given on the first save
 * and never changes. A summary the admin has marked final is closed to the
 * doctor's link: the admin has the last word.
 */
export async function saveDischarge(stayId: string, body: unknown, by: 'admin' | 'doctor', prisma: PrismaClient, doctorId?: string) {
  const stay = await prisma.patientStay.findUnique({ where: { id: stayId } });
  if (!stay) return { error: 404 as const };
  const before = (stay.discharge || {}) as Partial<Discharge>;
  if (by === 'doctor' && before.final) return { error: 409 as const };
  const input = dischargeSchema.partial().extend({ final: z.boolean().optional() }).strict().parse(body);
  if (by === 'doctor') delete input.final;
  // A doctor writing a summary no one has signed yet signs it.
  if (by === 'doctor' && doctorId && !before.doctor_id && !input.doctor_id) input.doctor_id = doctorId;
  let no = before.no;
  if (!no) {
    const settings = await prisma.settings.findUnique({ where: { id: 'singleton' } });
    const count = await prisma.patientStay.count({ where: { discharge: { not: Prisma.DbNull } } });
    no = letterheadOf(settings?.letterhead).discharge_format
      .replace('{YYYY}', String(stay.end_date.getUTCFullYear()))
      .replace('{N}', String(count + 1).padStart(4, '0'));
  }
  // A field the caller did not send is left as it is.
  const sent = Object.fromEntries(Object.entries(input).filter(([k]) => k in (body as object) || (k === 'doctor_id' && input.doctor_id)));
  const next = { ...before, ...sent, no, final: input.final ?? before.final ?? false };
  await prisma.patientStay.update({ where: { id: stayId }, data: { discharge: next as Prisma.InputJsonValue } });
  return { ok: true as const };
}

/**
 * What the summary still lacks, for the card's checklist bar (#285 story 8). It informs and
 * never blocks: the summary prints with these as blank lines to write by hand. `where` says
 * which sheet holds the field, so a tap on a missing item opens it.
 */
export type Missing = { key: string; label: string; where: 'details' | 'summary' };
function readiness(d: Discharge, p: { emergency_phone: string | null }, hasDoctor: boolean) {
  const items: [string, string, 'details' | 'summary', boolean][] = [
    ['address', 'Address', 'details', !!d.address],
    ['country', 'Country', 'details', !!d.country],
    ['passport', 'Passport or ID', 'details', !!d.passport],
    ['registration_no', 'Registration no.', 'details', !!d.registration_no],
    ['emergency_phone', 'Emergency phone', 'details', !!p.emergency_phone],
    ['doctor', 'Doctor to sign', 'summary', hasDoctor],
    ['diagnosis', 'Final diagnosis', 'summary', !!d.diagnosis],
    ['follow_up', 'Follow-up', 'summary', !!d.follow_up || !!d.follow_up_date],
  ];
  return { total: items.length, done: items.filter((i) => i[3]).length, missing: items.filter((i) => !i[3]).map(([key, label, where]): Missing => ({ key, label, where })) };
}
