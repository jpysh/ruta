# Working on AyurCalm Scheduler (Ruta)

Self-hosted appointment and therapy scheduler for wellness centres, built first for residential
Ayurveda centres. Public, AGPL-3.0, one solo maintainer. Human contributors: [CONTRIBUTING.md](CONTRIBUTING.md).

## Real data: read first

The project is in **alpha**, aiming to add one centre a week.

- **Every centre except `demo` may hold real data.** Never delete, reseed, reset or overwrite one.
  Never `down -v`, remove volumes or prune on anything named `ruta-*`. Deleting a centre is the maintainer's job.
- **Schema changes keep existing data.** Write a migration and run `bash scripts/migration-test.sh`.
- Develop and test only on the local dev copy or a named throwaway stack, never on a live centre.
- A merge to `main` reaches live centres at the next release. Releases are ad hoc (`docs/qa-plan.md`).
- No alert or customer emails are sent. Do not build flows that depend on email.
- The maintainer's Mac mini is a small shared server: stop every stack you start.

## The maintainer

Solo and non-technical; knows the centre and the product, does not read code. Decide technical
questions yourself and say what you decided in plain English. Ask only about the business. Do the
work rather than handing back steps. Already decided, never ask again: merging reviewed work once checks pass, ad hoc
releases after a passing release check, and removing this project's own finished worktrees and test leftovers.
Nobody live is available to test: simulate the admin, and take clinical defaults from published sources. Still ask
before deleting a centre's data, contacting anyone, or spending money. Verify against the running app and say what you looked at.

## Product rules

- Anything a receptionist might change lives in the database and Settings. Env vars are install-time only.
- One centre per install. Multi-tenancy is out of scope.
- `docker compose up -d` stays the entire install.
- Availability is decided on the server only (`availability.ts`, `appointmentGuard.ts`, `scheduler.ts`,
  `replan.ts`, `dayCheck.ts`). A screen asks; it never decides. The day is planned in one pass.
- "Today" is the centre's day from `Settings.timezone`, never the machine's clock or UTC.
- The seeded demo day carries its problems on purpose (therapist on leave with treatments booked).
- The printed day sheet is the product. Design for the admin's phone; desktop only widens it.
- The app first, AI (MCP, #100) later.
- Out of scope, settled (#53 §2, §5): self-booking, payments, marketplace, marketing, multi-location, payroll, GST billing.

## Where things are

`src/` React front end (only UI kit: `components/kit.tsx`), `server/src/` Express + Prisma + Zod,
`provisioner/` hosted trials. Map: `docs/architecture.md`. Server traps: `server/CLAUDE.md`.
Screens: `docs/design/DESIGN.md` and `STORIES.md`, read before touching one. Tests: `docs/testing.md`.
Releases and backups: `docs/qa-plan.md`.

## Run and check

```bash
npm run dev:up      # build and start http://localhost:8080 (admin@example.com / demo1234)
npm run dev:down    # stop it when done, data kept
npm run qa          # server rule tests (rebuilds the dev copy; dev:reset and qa:fresh wipe it)
npm run build && (cd server && npm run build)
```

- Lockfiles are generated on Linux (`node:24-slim`), never on macOS.
- `npm run lint` has many old `no-explicit-any` errors; add none.
- A bug fix leaves one test. Test dates are fixed in 2030, never `new Date()`.
- A change to how a screen or sheet looks is seen on a running copy, at 100% and 200% text, before it merges.
- A failed test: read its trace, then search every test for the same cause and fix them together. Never only rerun.

## Conventions

Comments say why. British spelling in user-facing text. Zod validates every request body. Never
return `password_hash` or reset tokens. Commit messages in prose with `Closes #N`.

## How a session works

- Skills: `ship` (change to merged), `walk` (exploratory test), `polish-batch` (cosmetics), `sprint` (a lead with child sessions).
- One theme and one PR per session, small enough to revert. Verify a problem exists before fixing it.
- What is next: `docs/roadmap.md`; keep it current. Open issues are only work in flight. Two failed attempts at the same fix: stop and report.
- Record each decision in its own file in `docs/design/decisions/`.
- Keep prose under 3,000 characters.
