# Testing and pull-request checks

Moved out of CLAUDE.md (6 Oct). The summary and the rules that always apply are in CLAUDE.md; this is the detail.

**Test policy until launch (decided 6 Oct; supersedes the list below where they differ).**
Tests exist to protect the printed day sheet and the planner, not to pin every pixel while the screens
still change weekly. Before launch:
- **Blocks a merge:** builds, `tsc` at or under its count, `npm run qa` (the server rule tests: planner,
  availability, printed sheets, import/export and restore, auth, diet) and a *smoke* set of ten
  browser tests tagged `@smoke` (sign in, the day shows, book a treatment, print downloads a PDF,
  therapist off then fix then Undo, a new trial's wizard reaches the day). Nothing else blocks.
- **Advisory, run nightly and before a release, never fixed inside a feature PR:** every other browser
  test (audit4, phoneAudit, critical, tapCount and the rest). A red one becomes one issue; a session
  repairs them together in one weekly "test repair" PR. A feature PR does not edit them unless it is
  the PR that breaks the smoke set.
- **Screens are checked by the screenshot UAT**, not by new browser tests. Tap counts are a report, not a gate.
- **Locally run only** the smoke set and the server tests for the area changed. No full e2e per PR.
- **New tests:** a server rule or a bug fix gets one (a bug fix always does); a screen change gets none.
After launch (a real centre using it): server tests stay blocking; the smoke set stays blocking on every
PR; the full browser set runs nightly and before each release and blocks a release, not a PR; every bug
found by a user leaves one regression test; production watches (health ping, daily check, a monthly
restore drill from the backup, alerts to the maintainer) matter more than more browser tests.
- **Release check:** Actions, "Release check", Run workflow. It runs the full browser set on main and goes
  red on any failure; release only from a green run (#319).
  It also runs on every merge to main that reaches the app, and its `evening` job runs `npm run qa` with the centre's clock at about 21:00.

**What to run before a pull request** (agreed 2026-09-27, while there are no
users). CI from a fresh database is the gate; don't repeat it locally.
- Always: front-end `tsc` (0 errors: `npx tsc -p tsconfig.app.json --noEmit`) and the tests for the area changed.
- Screen change: no browser suite locally (see the test policy above); drive the screen at 375px
  and run the screenshot UAT when it is big or visual. If you do run `playwright test --grep @smoke`
  locally, start the stack as CI does (`npm run qa` first, or
  `RATE_LIMIT_WRITES=1000 docker compose up -d --build`).
- Screenshots come from Playwright at 375×812 (`scripts/uat.mjs`, `scripts/walk.mjs`), not from the
  browser pane.
- Scheduler, planner or day sheet change: `npm run qa` locally too, and read the PDF.
- Every bug fix leaves one test that would have caught it.
- A `@smoke` test must not depend on the hour or on where the pointer rests: build its own
  problem on its own day. One that did broke CI for every pull request after 15:00 (#173).
- A large issue (a screen plus new server endpoints) goes in parts, merged in
  order: server with its test, then the screen with its tap counts, then any
  leftovers. The issue closes when its last part merges. Merge a part
  before building on it; never stack more than one open PR.
- A failure unrelated to the change: fix it in the same PR if it blocks the merge
  and takes under 15 minutes; otherwise note it in the PR and open a small issue.
.

A test that needs a date builds its own fixed day in 2030, as `daySheet.test.ts`
does, never `new Date()` or the seeded day, which moves with today.

A browser test takes the centre's day, time and zone from `tests/e2e/centre.ts` (`centreDay`, `centreTime`,
`TZ`) and never writes a zone or an offset: on GitHub the test centre sits where it is about 10:00
(`tests/e2e/morning.sh`), not in India. `server/src/tests/e2eZone.test.ts` fails when one does.

Looking at the PDF is part of the check:

```bash
pdftotext -layout day.pdf - | head -40      # is the text there at all
pdftoppm -png -r 75 -f 1 -l 1 day.pdf page  # is it where it should be
```

**Finish with a screenshot UAT, not a "check it yourself" list** (decided 5 Oct). Run it when a change is big or changes how something looks or moves; small or invisible changes (docs, tests, wording) need only the PR note, and several small changes may share one UAT. Polishing phase: one UAT per batch, before launch.
Claude does the maintainer's five steps itself at 375×812 with `node scripts/uat.mjs <date-slug>`
(edit its STEPS for the session): a screenshot and a pass/fail line per step in
`docs/design/uat/<date-slug>/README.md`, committed with the PR so it can be checked later. Report
the table, not instructions. Only a step that needs a human (a CAPTCHA, a real phone's print, a
password, an account) goes to the maintainer, one line each. Leave the app open in the browser pane
(signed in by API token, phone size) at the screen the work touched.

**Count the taps.** `tests/e2e/tapCount.spec.ts` prints each daily job's taps
beside the design's target. It is a report in the nightly run, not a gate. A session that
builds a job states before and after in the PR.

## Loops (8 Oct 2026)

Between 5 and 9 Oct, 148 issues were filed and nearly all came from **walks** (a whole
journey on a fresh centre, in another timezone, after closing, at 200% text), not from
per-PR screenshots, which mostly confirm what the author just built. The classes that
recurred, and what stops them recurring:

| Class (examples) | Guard |
|---|---|
| Clock: phone's zone against the centre's; after closing; midnight | nightly zone matrix (Pacific/Pago_Pago, America/New_York, Pacific/Auckland) on the day, leave and guest-link screens; `tests/e2e/leaveLists.spec.ts`: a part of today already ended is not listed (#743); `tests/e2e/dayByDate.spec.ts`: yesterday and tomorrow taken by date, never the clock minus 24 hours (#784); `tests/e2e/stayZone.spec.ts`: a stay's sheet (Arriving or Arrived, Leaves today, Did not arrive) at 23:30 and 00:30 India time from phones in India, New York and Auckland (#1197) |
| Clock in a test: a button rightly gone once the last treatment is over (four tests, 25 Dec) | the browser tests run on a centre where it is about 10:00 (`tests/e2e/morning.sh`), and a test that needs an hour sets it with `centreTime` |
| Clock on the server: the machine's UTC date read as the centre's today (#732) | `server/src/tests/centreDay.test.ts` in `npm run qa`: no `new Date().toDateString()`, `.getDate()`, `.toISOString().slice(0, 10)` and the like outside tests |
| A screen's words or number disagree with the server's ("16 will go", the server deletes 66; "pill shows 12", it shows 5) | a server-computed count rendered, never re-derived; a test asserting both read the same function |
| Seed hides first-day gaps (no therapies asked, examples not marked) | the sign-up-to-printed-sheet walk, run before a release |
| Text cut at 200% | `tests/e2e/textCut.spec.ts` (nightly): the day, the team, Availability with its picker, Guest rooms, Change day, a therapist link and Settings > Therapies and What needs you at 375px and 200% text, text clipped or drawn over text; `scripts/walk.mjs` uses the same check (`scripts/cutText.mjs`) on every screen |
| Wording and counts | polish batch per screen group |

Industry practice agrees (session-based exploratory testing next to automated regression:
automate what is known and stable, explore what is new or changed, and turn each found bug
into a regression check once fixed).
