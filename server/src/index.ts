import { PRODUCT } from './product.js';
import 'dotenv/config';
// Routes are async and validate with Zod. Without this, a rejected handler —
// which a malformed request body is enough to cause — never reaches the error
// middleware below: Express 4 leaves it unhandled and Node exits, taking every
// session with it because JWT_SECRET is regenerated on restart.
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { app } from './server.js';
import { prisma } from './server.js';
import { setWords } from './words.js';
import { authRouter, requireAuth, warnIfDefaultAdminUnchanged, loadJwtSecret } from './auth.js';
import { settingsRouter, publicSettingsRouter, resetDemo } from './settings.js';
import { DEMO, demoGuard, scheduleDemoResets } from './demo.js';
import { linkRouter } from './links.js';
import { trialGuard } from './trial.js';
import { usersRouter, accountRouter } from './users.js';
import { dietTemplatesRouter } from './dietTemplates.js';
import { packagesRouter, accommodationsRouter, guestRoomsRouter } from './catalogues.js';
import { mcpRouter, mcpKeyRouter } from './mcp.js';
import { logWrites } from './changeLog.js';
import { ZodError } from 'zod';
import { firstRefusal } from './plainErrors.js';
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const port = process.env.PORT ? Number(process.env.PORT) : 4000;
const host = process.env.HOST || '127.0.0.1';
const KEEP_ALIVE_TIMEOUT = 30000; // 30 seconds
const HEADERS_TIMEOUT = 35000; // 35 seconds

const expressApp = express();
expressApp.set('trust proxy', 1);
expressApp.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'interest-cohort=()');
  // Only the app's own code runs (#417). Styles allow inline because React style props and toasts use them.
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
  // The demo must never be mistaken for a centre's own install in search results (#84).
  if (DEMO) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});
expressApp.use(cors({
  origin: true,
  methods: ['GET','POST','PUT','DELETE'],
  allowedHeaders: ['Content-Type','CF-Access-JWT-Assertion','cf-connecting-ip','x-api-key'],
}));
// Settings carries a logo data: URI, so it gets a larger body limit than the
// rest of the API, which stays tight at 100kb.
expressApp.use((req: Request, res: Response, next: NextFunction) => {
  // Logos and a doctor's signature travel as data: URIs.
  // A passport or face photo arrives as the image itself, shrunk on the phone to about 200 kb.
  if (req.method === 'PUT' && /^\/api\/patients\/[^/]+\/(passport|face)-photo$/.test(req.path)) return express.raw({ type: 'image/*', limit: '3mb' })(req, res, next);
  // A photo or PDF to read patients from (#1426).
  if (req.method === 'POST' && req.path === '/api/patients/read') return express.raw({ type: ['image/jpeg', 'application/pdf'], limit: '8mb' })(req, res, next);
  // A prescription to keep (#1428). Whether the sender may is asked by the route; nothing is kept before that.
  if (req.method === 'POST' && /^\/api\/patients\/[^/]+\/prescriptions(\/read)?$/.test(req.path)) return express.raw({ type: ['image/jpeg', 'application/pdf'], limit: '8mb' })(req, res, next);
  if (req.path.startsWith('/api/settings') || req.path.startsWith('/api/staff')) return express.json({ limit: '2mb' })(req, res, next);
  return express.json({ limit: '100kb' })(req, res, next);
});

// Enhanced root /health endpoint with server metadata
expressApp.get('/health', async (_req: Request, res: Response) => {
  try {
    const ok = await Promise.race([
      prisma.$queryRaw`SELECT 1`.then(() => true),
      new Promise<boolean>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000))
    ]);
    res.json({
      ok,
      service: 'ayurcalm',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      memory: {
        heapUsedMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
        heapTotalMB: Math.round(process.memoryUsage().heapTotal / 1024 / 1024),
      },
      env: process.env.NODE_ENV || 'development',
    });
  } catch {
    res.status(200).json({
      ok: false,
      service: 'ayurcalm',
      timestamp: new Date().toISOString(),
      error: 'Health check failed',
    });
  }
});

function createRateLimiter(windowMs: number, max: number) {
  const store = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    // cf-connecting-ip is only trustworthy when Cloudflare sits in front and
    // overwrites it; otherwise any caller could pick a fresh count (#152).
    const cf = process.env.BEHIND_CLOUDFLARE === 'true' ? (req.headers['cf-connecting-ip'] as string) : '';
    const ip = String(cf || req.ip || req.socket.remoteAddress || '');
    const entry = store.get(ip);
    if (!entry || entry.resetAt <= now) {
      store.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (entry.count >= max) {
      // Say how long, so the form stays open and the admin knows when to tap again (#935).
      const wait = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(wait));
      res.status(429).json({ error: 'Too Many Requests', retry_after: wait });
      return;
    }
    entry.count += 1;
    next();
  };
}

// The test suite (qa, then the browser walk) reads more than an admin ever does; it raises this (scripts/qa.sh).
// express-rate-limit, not the hand-made one below, so the scanner sees the limit that sits before every route (#574).
const clientIp = (req: Request) => String((process.env.BEHIND_CLOUDFLARE === 'true' ? req.headers['cf-connecting-ip'] : '') || req.ip || req.socket.remoteAddress || '');
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: Number(process.env.RATE_LIMIT_CALLS) || 1200, standardHeaders: false, legacyHeaders: false,
  keyGenerator: clientIp, skip: (req) => req.path === '/health', validate: false,
  handler: (_req, res) => { res.status(429).json({ error: 'Too Many Requests' }); },
});
// 300 writes per address in 5 minutes: a 20-arrival morning adds a patient, a package and a few bookings each (#935),
// and it is still a stop for a runaway script. The test suite raises it (scripts/qa.sh).
const writeLimiter = createRateLimiter(5 * 60 * 1000, Number(process.env.RATE_LIMIT_WRITES) || 300);
const apptPostLimiter = createRateLimiter(60 * 1000, Number(process.env.RATE_LIMIT_WRITES) || 60);

expressApp.use('/api', globalLimiter);
// The AI assistant's door (#119). It carries its own key rather than a login
// session, so it sits outside /api and before the static site.
expressApp.use('/mcp', globalLimiter, mcpRouter);
// Login and health are the only unauthenticated API routes. Everything else
// requires a valid session token, reads included — appointment and patient
// data is not public.
// Ten wrong passwords per address in 15 minutes, then a wait (#417, #1002). Only failures count, so the test suite's many sign-ins pass.
// An address is whatever X-Forwarded-For says when the port is reached directly, so one account also stops
// after thirty, whichever address they come from: higher, so a stranger cannot lock the admin out with ten.
const failedSignIns = new Map<string, { count: number; resetAt: number }>();
expressApp.post('/api/auth/login', (req: Request, res: Response, next: NextFunction) => {
  const ip = String((process.env.BEHIND_CLOUDFLARE === 'true' ? req.headers['cf-connecting-ip'] : '') || req.ip || '');
  const keys: [string, number][] = [[`ip:${ip}`, 10], [`email:${String(req.body?.email || '').trim().toLowerCase()}`, 30]];
  const now = Date.now();
  for (const k of failedSignIns.keys()) if (failedSignIns.get(k)!.resetAt <= now) failedSignIns.delete(k);
  if (keys.some(([k, max]) => (failedSignIns.get(k)?.count ?? 0) >= max)) {
    res.status(429).json({ error: 'Too many wrong passwords. Try again in 15 minutes.' });
    return;
  }
  res.on('finish', () => {
    if (res.statusCode !== 401) return;
    for (const [k] of keys) {
      const e = failedSignIns.get(k);
      if (!e || e.resetAt <= Date.now()) failedSignIns.set(k, { count: 1, resetAt: Date.now() + 15 * 60 * 1000 });
      else e.count += 1;
    }
  });
  next();
});
// The centre's words, read once per request so every message and sheet uses them.
expressApp.use('/api', async (_req: Request, _res: Response, next: NextFunction) => {
  setWords(await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { centre_kind: true, word_patient: true, word_therapist: true, word_leaving: true } }));
  next();
});
expressApp.use('/api/auth', authRouter);
// Private links (#219) carry their own key in the path, like the public settings.
expressApp.use('/api/public/link', linkRouter);
expressApp.use('/api/public', publicSettingsRouter);
expressApp.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const p = req.path || '';
  if (p === '/health' || p.startsWith('/public/')) return next();
  return requireAuth(req, res, next);
});
expressApp.use('/api', logWrites(prisma));
expressApp.use('/api', (req: Request, res: Response, next: NextFunction) => {
  // The day check is a POST only to carry a body; it writes nothing, and
  // Verify calls it on every change, so it stays under the global limit (#152).
  if (req.path === '/day-check') return next();
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') {
    return writeLimiter(req, res, next);
  }
  next();
});
// Writes take turns (#896): every booking path checks who is free and then saves,
// so two phones on one login booking the same slot at once both got in. One
// process per centre, so a queue here covers every path.
// Reading a photo saves nothing and takes seconds, so nobody's booking waits behind it (#1426).
// ponytail: in-process queue; a second app process would need a database lock.
let writing: Promise<void> = Promise.resolve();
expressApp.use('/api', (req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS' || req.path === '/day-check' || req.path === '/patients/read' || /^\/patients\/[^/]+\/prescriptions(\/read)?$/.test(req.path)) return next();
  const before = writing;
  writing = new Promise<void>((done) => { before.then(() => { res.on('close', () => done()); next(); }); });
});
expressApp.use('/api', demoGuard);
expressApp.use('/api', trialGuard);
expressApp.post('/api/appointments', apptPostLimiter);
expressApp.use('/api/settings', settingsRouter);
expressApp.use('/api/users', usersRouter);
expressApp.use('/api/account', accountRouter);
expressApp.use('/api/diet-templates', dietTemplatesRouter);
expressApp.use('/api/packages', packagesRouter);
expressApp.use('/api/accommodations', accommodationsRouter);
expressApp.use('/api/guest-rooms', guestRoomsRouter);
expressApp.use('/api/mcp-key', mcpKeyRouter);
expressApp.use('/api', app);

// The daily schedule and therapist rota PDFs are served by the router mounted
// at /api above (server/src/server.ts). A second handler here never ran.

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const staticDir = path.resolve(__dirname, '../../dist');
if (fs.existsSync(staticDir)) {
  // Hashed build files never change under a name (#416): each is compressed once at start, and the phone caches it for a year.
  // The route reads only this map, never the disk.
  const types: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
  const assetsDir = path.join(staticDir, 'assets');
  const packed = new Map<string, { type: string; raw: Buffer; br: Buffer; gz: Buffer }>();
  for (const name of fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : []) {
    const type = types[path.extname(name)];
    if (!type) continue;
    const raw = fs.readFileSync(path.join(assetsDir, name));
    packed.set(`/assets/${name}`, { type, raw, br: zlib.brotliCompressSync(raw), gz: zlib.gzipSync(raw, { level: 9 }) });
  }
  expressApp.get('/assets/{*path}', (req: Request, res: Response, next) => {
    const p = packed.get(req.path);
    if (!p) return next();
    const accepts = String(req.headers['accept-encoding'] || '');
    const enc = /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : null;
    res.set({ 'Content-Type': p.type, 'Cache-Control': 'public, max-age=31536000, immutable', Vary: 'Accept-Encoding' });
    if (enc) res.set('Content-Encoding', enc);
    res.send(enc === 'br' ? p.br : enc === 'gzip' ? p.gz : p.raw);
  });
  expressApp.use(express.static(staticDir, { index: false }));
  expressApp.get('/api/{*path}', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not Found' });
  });
  // A shared link's title and description name Ayurveda only for an Ayurveda centre.
  const page = fs.readFileSync(path.join(staticDir, 'index.html'), 'utf8');
  const neutral = page.replace(/Ayurvedic therapy centers/g, 'wellness centres').replace(/Ayurvedic Therapy Centre/g, 'Wellness Centre');
  expressApp.get('/{*path}', async (_req: Request, res: Response) => {
    const s = await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { centre_kind: true } }).catch(() => null);
    res.set('Cache-Control', 'no-cache').type('html').send((s?.centre_kind ?? 'ayurveda') === 'ayurveda' ? page : neutral);
  });
}
if (!fs.existsSync(staticDir)) {
  expressApp.get('/', (_req: Request, res: Response) => {
    res.status(200).send(`${PRODUCT} API`);
  });
  expressApp.get('/{*path}', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not Found' });
  });
}

// The secret is resolved before the first request, so nothing is ever signed
// with a key that is about to be replaced.
await loadJwtSecret();

// Start server with timeouts
const server = expressApp.listen(port, host, () => {
  console.log(`${PRODUCT} API listening on http://${host}:${port}`);
  if (!DEMO) void warnIfDefaultAdminUnchanged();
  scheduleDemoResets(resetDemo);
});

server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT;
server.headersTimeout = HEADERS_TIMEOUT;

expressApp.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      ...firstRefusal(err),
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }
  // Body parsing sets a 4xx status (malformed JSON, body too large): the client's fault.
  if (err?.status >= 400 && err.status < 500) {
    res.status(err.status).json({ error: err.type === 'entity.too.large' ? 'Request too large' : 'Invalid request body' });
    return;
  }
  // Prisma: the record to update or delete does not exist.
  if (err?.code === 'P2025') {
    res.status(404).json({ error: 'Not Found' });
    return;
  }
  console.error('[api] unhandled error', err);
  res.status(500).json({ error: 'Internal Server Error' });
});

function shutdown() {
  import('./server.js').then(({ prisma }) => {
    prisma.$disconnect().finally(() => process.exit(0));
  }).catch(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
