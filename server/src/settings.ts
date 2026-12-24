import express, { Router, type Request, type Response, type NextFunction } from 'express';
import { centreClock, outsideCentreHours } from './availability.js';
import { exportCentre, importCentre, ImportRefused } from './transfer.js';
import { z } from 'zod';
import { firstRefusal } from './plainErrors.js';
import { Prisma } from '@prisma/client';
import { prisma } from './server.js';
import { NotExample, wipeDemo, makeItMine, plainAccommodation, KEEPABLE, type Keep } from './demoData.js';
import { EXAMPLE_KIND, KINDS, KIND_IDS, kindOf, setKind } from './kinds/index.js';
import { letterheadSchema } from './discharge.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, join } from 'node:path';
import { readdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import rateLimit from 'express-rate-limit';
import { fileURLToPath } from 'node:url';
import { DEMO, nextReset } from './demo.js';
import { trialInfo } from './trial.js';
import { updateInfo } from './update.js';
import { madeWith } from './product.js';
import { DEFAULT_ADMIN_EMAIL, DEFAULT_ADMIN_PASSWORD } from './auth.js';

const SINGLETON_ID = 'singleton';

/** Roughly 1MB of base64, enough for a logo and small enough to keep in a row. */
const MAX_LOGO_CHARS = 1_400_000;

/**
 * Whoever supports this software by default. Overridable at install time so a
 * fork or a centre with its own support desk is not pointed at ours.
 */
const DEFAULT_SUPPORT_WHATSAPP = process.env.DEFAULT_SUPPORT_WHATSAPP ?? '420777558262';

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;

const timeString = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Expected HH:MM');

/**
 * A mistyped zone is stored happily and then surfaces much later as a day sheet
 * printed for the wrong day, so it is checked here rather than trusted. Node
 * knows the zone table; asking it is cheaper than shipping our own list.
 */
const isRealTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const settingsSchema = z.object({
  centre_name: z.string().trim().min(1).max(120),
  address: z.string().trim().max(400).nullish(),
  timezone: z.string().trim().min(1).max(64).refine(isRealTimezone, 'Expected an IANA timezone name, such as Asia/Kolkata'),
  currency: z.string().trim().min(1, 'Currency symbol cannot be empty.').max(4, 'Currency symbol is too long: 4 characters at most, like Rs or $.').optional(),
  opening_time: timeString,
  closing_time: timeString,
  slot_minutes: z.number().int().refine(n => [15, 20, 30, 60].includes(n), 'Expected 15, 20, 30 or 60'),
  working_days: z.array(z.enum(WEEKDAYS)).min(1, 'Pick at least one working day'),
  logo: z.string().max(MAX_LOGO_CHARS).nullish().refine(
    v => !v || v.startsWith('data:image/'),
    'Logo must be a data: URI for an image',
  ),
  // Digits only: wa.me rejects a plus sign, spaces or a leading zero.
  support_whatsapp: z.string().trim().regex(/^\d{8,15}$/, 'Use international format with no + or leading zero, e.g. 420777558262').or(z.literal('')).nullish(),
  patient_support_whatsapp: z.string().trim().regex(/^\d{8,15}$/, 'Use international format with no + or leading zero, e.g. 420777558262').or(z.literal('')).nullish(),
  before_treatment: z.string().trim().max(200).nullish(),
  setup_complete: z.boolean().optional(),
  centre_kind: z.enum(KIND_IDS).optional(),
  own_treatments: z.boolean().optional(),
  doctor_sees_guests: z.boolean().optional(),
  morning_check: z.boolean().optional(),
  word_patient: z.enum(['Patient', 'Guest']).optional(),
  word_therapist: z.enum(['Therapist', 'Teacher']).optional(),
  word_leaving: z.enum(['Discharge', 'Departure']).optional(),
  enforce_gender_match: z.boolean().optional(),
  max_treatments_per_day: z.number().int().min(1).max(12).optional(),
  show_footer: z.boolean().optional(),
  letterhead: letterheadSchema.optional(),
}).refine(
  v => toMinutes(v.closing_time) > toMinutes(v.opening_time),
  { message: 'Closing time must be after opening time', path: ['closing_time'] },
);

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Reads settings, creating the row with defaults on first access. */
export async function getSettings() {
  const existing = await prisma.settings.findUnique({ where: { id: SINGLETON_ID } });
  if (existing) return existing;
  return prisma.settings.create({
    data: {
      id: SINGLETON_ID,
      // Honours CENTRE_NAME on a fresh install so the PDF is right before
      // anyone opens the Settings page.
      centre_name: process.env.CENTRE_NAME || 'Wellness Centre',
      support_whatsapp: DEFAULT_SUPPORT_WHATSAPP || null,
      patient_support_whatsapp: DEFAULT_SUPPORT_WHATSAPP || null,
    },
  });
}

/** Writes are admin-only; everyone signed in may read. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== 'admin') {
    res.status(403).json({ error: 'Administrator access required' });
    return;
  }
  next();
}

export const settingsRouter = Router();

settingsRouter.get('/', async (_req: Request, res: Response) => {
  const settings = await getSettings();
  res.json({ ...settings, uses_purification: kindOf(settings.centre_kind).purification });
});

settingsRouter.put('/', requireAdmin, async (req: Request, res: Response) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(firstRefusal(parsed.error));
    return;
  }
  await getSettings();
  // A field the caller did not send is left as it is — the setup wizard saves
  // opening hours without touching the support numbers, and must not wipe them.
  // Sending an empty string is how you deliberately clear one.
  const data: Record<string, unknown> = {
    ...parsed.data,
    address: parsed.data.address ?? null,
    logo: parsed.data.logo ?? null,
  };
  for (const key of ['support_whatsapp', 'patient_support_whatsapp', 'before_treatment'] as const) {
    if (parsed.data[key] === undefined) delete data[key];
    else data[key] = parsed.data[key] || null;
  }
  const saved = await prisma.$transaction(async (tx) => {
    if (parsed.data.centre_kind) await setKind(tx, parsed.data.centre_kind);
    return tx.settings.update({ where: { id: SINGLETON_ID }, data });
  });
  // Shorter hours leave bookings outside them; say how many, and the first day, so the admin can fix them in the day check.
  const clock = centreClock(saved.timezone || 'Asia/Kolkata');
  const ahead = await prisma.appointment.findMany({
    where: { status: { in: ['pending', 'confirmed'] }, scheduled_date: { gte: new Date(`${clock.date}T00:00:00.000Z`) } },
    orderBy: [{ scheduled_date: 'asc' }, { start_time: 'asc' }],
    select: { scheduled_date: true, start_time: true, duration_minutes: true },
  });
  const outside = outsideCentreHours(saved.opening_time, saved.closing_time, ahead.filter((a) => a.scheduled_date.toISOString().slice(0, 10) > clock.date || a.start_time >= clock.time));
  res.json({ ...saved, outside_hours: { count: outside.length, first_date: outside[0]?.scheduled_date.toISOString().slice(0, 10) ?? null } });
});

// The setup card (#288): an item is reviewed once the admin has opened it; nothing here blocks anything.
export const SETUP_ITEMS = ['hours', 'rules', 'centre', 'catalogues', 'people'] as const;
settingsRouter.put('/setup-reviewed', requireAdmin, async (req: Request, res: Response) => {
  const parsed = z.object({ item: z.enum(SETUP_ITEMS) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Unknown setup item' }); return; }
  const { setup_reviewed } = await getSettings();
  const saved = await prisma.settings.update({ where: { id: SINGLETON_ID }, data: { setup_reviewed: [...new Set([...setup_reviewed, parsed.data.item])] } });
  res.json({ setup_reviewed: saved.setup_reviewed });
});

/** The kinds of centre to pick from (#1453), each with what Make it mine lists for it. */
settingsRouter.get('/kinds', async (_req: Request, res: Response) => {
  res.json(Object.entries(KINDS).map(([id, k]) => ({
    id, label: k.label, ...k.facts, ...k.words, rooms: k.rooms.map((r) => r.name), classes: k.classes.map(({ name, start, end, stay }) => ({ name, start, end, stay })),
    therapies: k.therapies.filter((t) => !t.consultation).map((t) => ({ name: t.name, common: k.common.includes(t.name) })),
  })));
});

// Setup sent twice, or from an old tab or email, must never delete a centre's own data.
const ALREADY_REAL = 'Your centre is already set up. Nothing was changed.';
const alreadyReal = (e: unknown) => { if (e instanceof NotExample) return null; throw e; };

const clearDemoData = (keep: Keep[] = []) => prisma.$transaction((tx) => wipeDemo(tx, keep), { timeout: 120000 });

// `keep` names what stays (#108); "templates" is the wizard's therapies and rooms.
settingsRouter.post('/clear-demo-data', requireAdmin, async (req: Request, res: Response) => {
  const { keep } = z.object({ keep: z.union([z.literal('templates'), z.array(z.enum(KEEPABLE))]).optional() }).parse(req.body ?? {});
  const deleted = await clearDemoData(keep === 'templates' ? ['therapies', 'rooms'] : keep).catch(alreadyReal);
  if (!deleted) { res.status(409).json({ error: ALREADY_REAL }); return; }
  await plainAccommodation(prisma);
  res.json({ ok: true, deleted });
});

/**
 * Make it mine (#729), in one go (see makeItMine). Residents are added
 * afterwards through POST /patients, the same guard as any new resident.
 */
settingsRouter.post('/make-it-mine', requireAdmin, async (req: Request, res: Response) => {
  const name = z.string().trim().min(1).max(80);
  const body = z.object({
    centre_name: name,
    kind: z.enum(KIND_IDS).default(EXAMPLE_KIND),
    team: z.array(z.object({ name, gender: z.enum(['male', 'female']), doctor: z.boolean() })).max(60),
    // The example's rooms and therapies by id; another kind's by their name in its list.
    rooms: z.array(z.object({ id: name, name })).max(60),
    consult_room: name.default('OPD'),
    therapy_ids: z.array(name).max(200),
    classes: z.array(name).max(50).default([]),
    new_therapies: z.array(name).max(100).default([]),
    opening_time: timeString.optional(),
    closing_time: timeString.optional(),
  }).refine((b) => !KINDS[b.kind].facts.own_treatments || b.therapy_ids.length + b.new_therapies.length > 0, 'Keep at least one therapy.')
    .refine((b) => !KINDS[b.kind].facts.own_treatments || (b.rooms.length > 0 && b.team.length > 0), 'Keep at least one treatment room and one person in the team.')
    .refine((b) => !b.opening_time === !b.closing_time && (!b.opening_time || toMinutes(b.closing_time!) > toMinutes(b.opening_time)), 'Closing time must be after opening time').parse(req.body);
  const done = await prisma.$transaction(async (tx) => { await makeItMine(tx, body); return true; }, { timeout: 120000 }).catch(alreadyReal);
  if (!done) { res.status(409).json({ error: ALREADY_REAL }); return; }
  res.json({ ok: true });
});

/**
 * Rebuilds the demo from today, so a test install that has run past its
 * bookings gets a fresh four months. Refused once the demo has been cleared:
 * by then the data is the centre's own.
 */
export async function resetDemo() {
  const settings = await prisma.settings.findUnique({ where: { id: SINGLETON_ID } });
  if (!settings?.demo_data) return false;
  await clearDemoData();
  // A rule or a kind one demo visitor changed would change what the next one is shown (#389).
  await prisma.$transaction((tx) => setKind(tx, EXAMPLE_KIND));
  await prisma.settings.update({ where: { id: SINGLETON_ID }, data: { attention_rules: Prisma.DbNull, ...KINDS[EXAMPLE_KIND].facts, ...KINDS[EXAMPLE_KIND].words } });
  // The seed is the same script a new install runs; it only fills an empty database.
  const seed = fileURLToPath(new URL('../src/seed.ts', import.meta.url));
  await promisify(execFile)('npx', ['tsx', seed], { cwd: dirname(dirname(seed)), timeout: 10 * 60 * 1000 });
  return true;
}
settingsRouter.post('/reset-demo-data', requireAdmin, async (_req: Request, res: Response) => {
  if (!(await resetDemo())) return res.status(409).json({ error: 'This install holds the centre\'s own data, not demo data' });
  res.json({ ok: true });
});

/**
 * The only settings a patient may see, on their own unauthenticated page:
 * the centre's name and the contact they should use. Nothing else is exposed.
 */
export const publicSettingsRouter = Router();

/** The centre's own words, for screens and private links: three words, nothing else. */
publicSettingsRouter.get('/words', async (_req: Request, res: Response) => {
  const s = await getSettings();
  res.json({ word_patient: s.word_patient, word_therapist: s.word_therapist, word_leaving: s.word_leaving, examples: kindOf(s.centre_kind).examples });
});

publicSettingsRouter.get('/support', async (_req: Request, res: Response) => {
  const settings = await getSettings();
  res.json({
    centre_name: settings.centre_name,
    // Only the centre's own number: while it is still the maintainer's (the default), residents are not sent there (#273 M1).
    patient_support_whatsapp: settings.patient_support_whatsapp && settings.patient_support_whatsapp !== settings.support_whatsapp ? settings.patient_support_whatsapp : null,
    trial: await trialInfo(),
    // An install still showing its example centre (#728): the admin is offered Make it mine. Not on the public demo.
    example: settings.demo_data && !DEMO,
    made_with: madeWith(settings),
    ...(DEMO && { demo: { email: DEFAULT_ADMIN_EMAIL, password: DEFAULT_ADMIN_PASSWORD, next_reset: nextReset() } }),
  });
});

settingsRouter.get('/update', requireAdmin, async (_req: Request, res: Response) => {
  res.json({ update: await updateInfo() });
});

// Backups (#236): the backup service writes into /backups; the admin sees the
// newest and can take a copy off the machine from their phone.
const BACKUPS = process.env.BACKUP_PATH || '/backups';
async function backupFiles() {
  const names = (await readdir(BACKUPS).catch(() => [] as string[])).filter((n) => /^ayurcalm-\d{8}-\d{4}\.sql\.gz$/.test(n)).sort().reverse();
  return Promise.all(names.map(async (name) => ({ name, ...(({ size, mtime }) => ({ size, at: mtime }))(await stat(join(BACKUPS, name))) })));
}
// A backup is the whole database: a handful of downloads an hour is plenty.
const backupLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 60 });
settingsRouter.get('/backups', backupLimiter, requireAdmin, async (_req: Request, res: Response) => {
  const files = await backupFiles();
  // The first is made ten minutes after the start; twenty leaves it time to finish on a slow computer (#1418).
  res.json({ count: files.length, latest: files[0] ?? null, due: !files.length && process.uptime() < 20 * 60 });
});
settingsRouter.get('/backups/latest', backupLimiter, requireAdmin, async (_req: Request, res: Response) => {
  const [latest] = await backupFiles();
  if (!latest) { res.status(404).json({ error: 'No backup yet' }); return; }
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="${latest.name}"`);
  createReadStream(join(BACKUPS, latest.name)).pipe(res);
});

// Moving a centre between installs (#231): one file out, one file in.
settingsRouter.get('/export', backupLimiter, requireAdmin, async (_req: Request, res: Response) => {
  const day = centreClock((await getSettings()).timezone).date;
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="ayurcalm-export-${day}.json.gz"`);
  res.send(await exportCentre(prisma));
});
settingsRouter.post('/import', backupLimiter, requireAdmin, express.raw({ type: () => true, limit: '200mb' }), async (req: Request, res: Response) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) { res.status(400).json({ error: 'Choose an export file.' }); return; }
  try {
    res.json({ ok: true, imported: await importCentre(req.body, prisma) });
  } catch (e) {
    if (e instanceof ImportRefused) { res.status(409).json({ error: e.message }); return; }
    throw e;
  }
});
