# QA and release plan

Set by the maintainer on 26 Oct 2026 (#1178), before launch. Target: 2 to 10 new
centres a month, all hosted on the maintainer's Mac. Read this before changing
tests, releases, backups or hosting. How each test runs is in `testing.md`.

## Checks by kind of change

| Change | Before merge | Also |
|---|---|---|
| Wording, docs, look of a screen | builds, `tsc`, the ten `@smoke` tests | one after-shot (`scripts/uat-<issue>.mjs`) |
| Booking rules, planner, day sheet | the above and `npm run qa` | read the PDF (`pdftotext -layout`) |
| Database migration | the above | the migration runs on a copy of a real centre's backup (`scripts/migration-test.sh`, every Tuesday walk) |
| Docker, install, sign-up, updates | the above | a fresh install, and sign-up to wizard in under 3 minutes |
| Bug a centre reported | one test that fails without the fix | |

## Releases (ad hoc, run by Claude)

While no centre has real users of its own, a release goes out when there is something worth shipping (24 Dec 2026).

1. Number it: `"version"` in both `package.json` files (lockfiles inside `node:24-slim`), merged first;
   `scripts/check-version.mjs` fails CI on main once a tag is newer than the files (#1352).
2. On that commit: `scripts/migration-test.sh` on a copy of a real backup, the full browser set, and a walk at phone
   size as an admin (`hosting/tuesday-walk.md`, steps 1 to 5) and as every role (`scripts/walk-roles.mjs`, then `TEXT=200`). Anything red stops it.
   The full browser set and the server tests after closing time also run on each merge (`release.yml`), so look there first.
3. `touch ~/ruta-data/update-now`. The host tests the version once more, backs up each centre, updates it and checks
   `/api/health`. If one fails, every centre goes back to the old app version, never the database.
4. Check every centre, then publish the version they run as a GitHub release: self-hosted installs update to the newest
   release, not to `main`.

`touch ~/ruta-data/rollback-now` goes back one version. Evening treatments end by 18:00 in India, so release after that
once a centre is in real use.

**Monday 06:00** is the only scheduled job: health, security, up to 3 safe updates, and what waits for a release.

## Data

- Each centre is backed up every hour (48 kept, two days) and copied to R2 at :30,
  encrypted, once set up (`offsite-backup.md`); one weekly copy kept 4 weeks. At most about an hour of data lost.
- If the Mac fails, centres are restored onto the Oracle VM (set up before launch, idle until then) with `hosting/failover.sh`, aim 1 to 2 hours.
  A restore drill monthly (`hosting/restore-check.sh <centre>`), its time recorded. Alarm when a centre has no backup
  for 2 hours.

## Limits and bugs

- Ceiling on the Mac: 25 centres, or 70% memory or disk. Past it, move to a paid
  server. The Monday report gives the numbers.
- Centre admins report by WhatsApp or digitalmayasen@gmail.com. The maintainer
  forwards it; Claude opens an issue, fixes it with a regression test, and it ships
  in the next release, or the same day if a centre cannot work.
- Launch gate: the full nightly browser set green once just before the first paying
  centre; advisory after that.

## Still to build, one PR at a time

1. ~~Weekly walk and release~~ (done: `provisioner/index.mjs` and `hosting/tuesday-walk.md`).
2. ~~Automatic app-only rollback when a health check fails after a release~~ (done: `provisioner/index.mjs`; by hand, `touch ~/ruta-data/rollback-now`).
3. ~~Migration test on a copy of a real backup~~ (done: `scripts/migration-test.sh`, step 3 of the walk).
4. ~~The 2-hour no-backup alarm in MORNING.md~~ (done: the hourly watch in `provisioner/index.mjs`).
