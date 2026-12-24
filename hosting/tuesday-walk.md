# Release walk (#1178)

Run before every release. The weekly schedule is off since 24 Dec 2026 (`docs/qa-plan.md`), so the steps below are
followed in a session: use steps 1 to 5 and 7, then `update-now` in place of step 6.

---

Weekly release walk for AyurCalm. The owner has no coding experience and reads
/Users/webserver/ruta-data/MORNING.md each morning.

0. First check there is anything to release. Run
   `git -C /Users/webserver/code/Ranikhet/ayurcalm-scheduler fetch -q origin main`, then compare
   `git -C /Users/webserver/code/Ranikhet/ayurcalm-scheduler rev-parse origin/main` with the live version,
   `git -C /Users/webserver/ruta-host rev-parse HEAD`. If both commands work and give the same sha, nothing
   has merged since the live version: skip the walk. Do not create, change or delete release-ok, MORNING.md
   or anything else, and end with one line: `Walk skipped: nothing merged since the live version <sha7>`.
   Otherwise continue.
0b. Number the version, so it can be published after Wednesday. If the `"version"` in origin/main's
   `package.json` already has a release (`gh release view v<version> -R jpysh/ruta` works), then on a new
   branch in your own worktree raise the last number by one in both places:
   `docker run --rm -v "$PWD":/w -w /w node:24-slim sh -c "npm version <new> --no-git-tag-version && cd server && npm version <new> --no-git-tag-version"`.
   Open a PR, merge only when every check passes, then continue with the new origin/main. If this fails,
   walk without it and say so in MORNING.md.

1. In /Users/webserver/code/Ranikhet/ayurcalm-scheduler run `git fetch -q origin main`, note
   `git rev-parse origin/main` as the candidate, and make your own worktree of it under
   `.claude/worktrees/tuesday-walk-<yyyy-mm-dd>`. Never edit, switch branch or commit in the main folder.
2. Start it as a throwaway stack: `COMPOSE_PROJECT_NAME=walk APP_PORT=8398 RATE_LIMIT_WRITES=1000
   RATE_LIMIT_CALLS=10000 docker compose up -d --build --wait`, then wait for `/api/health`.
   Never touch :8080 or any `ruta-*` stack.
3. First `export E2E_BASE_URL=http://localhost:8398 COMPOSE_PROJECT_NAME=walk APP_PORT=8398`, so the browser
   tests use the throwaway stack and not the dev copy. Then run `bash scripts/migration-test.sh` (the candidate's migrations on a copy of the newest real
   backup, in its own throwaway stack on :8396). Then run `npm ci` and `npx playwright test` (the full nightly browser set) against it.
4. In the browser pane at phone size, signed in as admin@example.com / demo1234, walk as an admin
   would: today's day, a new booking, moving the on-leave therapist's treatments, sign-up to wizard
   (on the throwaway stack only), printing the day sheet (read it with `pdftotext -layout`).
5. Red = a FAIL from the migration test or a failing test in step 3, or anything in step 4 that would stop a centre working or print
   a wrong sheet. Rerun a failing test once alone to see whether it fails again. Open one issue per red finding.
   Fix a small red finding yourself: a clear bug, a few lines, with a test, no database migration, no
   dependency or major version change, nothing about sign-in rules, permissions or payments. Do it on a new
   branch in your own worktree, open a PR, merge only when every check passes, then start again from step 1
   with the new origin/main. At most 3 such fixes in one walk. Anything bigger, or a failed fix, stays red:
   tell the owner in MORNING.md what to ask for. If a command is refused by a permission check, do not work
   around it; leave the finding red and say so. Never run the release yourself.
6. If nothing is red, write the candidate's full sha to /Users/webserver/ruta-data/release-ok
   (one line). If anything is red, delete that file.
7. `docker compose -p walk down -v`, remove the worktree.
8. Put one line at the top of MORNING.md, under its heading:
   `Walk (<Tue 3 Nov>): <sha7> approved for Wednesday 20:00` or
   `Walk (<Tue 3 Nov>): STOP - <finding, under 15 words> (issue link); no release this week`.
