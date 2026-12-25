---
name: sprint
description: Raise the screens of one part of the day with a lead session and up to three child sessions, score, fix, see, merge, release. Use when the maintainer asks for a long unattended session or a round of improvements.
---
The lead decides, reads and merges. Children score and build. Learned over 24 and 25 Dec 2026, in three rounds.

**Before a child starts.** Main folder at `origin/main`. This file and the brief are ready first. Each child gets one part of the day, its own file list, and at most 5 pull requests of 4 fixes. Check the plan's usage; three children at most.

**1. Score, no code.** The child does each job as a person would at 375x812 on a copy, looks at the pictures, and scores it on the wow bar (`docs/design/STORIES.md`; ships at 13 of 16, no zero on time, facts or the sheet). It sends at most 10 faults, each with file and line, the smallest fix and the score. The lead checks the claims in the code and strikes what is a new feature.

**2. Fix.** One test for each bug. Then `git merge origin/main`, both builds, push, open the pull request. The child never merges.

**3. See.** Pictures at 100% **and 200%** text before the lead reads the diff; no picture, no merge. On 25 Dec they showed three faults that every test had passed. A printed paper is made for every stay in the example centre, not for one: the lone signature page showed only that way.

**4. Merge.** The lead reads every line, then turns auto-merge on.

**5. Score again** on the merged result. Stop when nothing is under 13.

**The test copy.** One on the machine at a time. The lead grants it; a child gives it back after each pull request without being asked, since a busy session reads messages late. Stop it with `docker compose -p <name> stop`, never more. Pages with made-up answers need no copy: `npx vite` on a port of your own, or you test another session's code.

**Traps**
- Browser tests take the day, time and zone from `tests/e2e/centre.ts`. Never write a zone or an offset.
- Also try things after closing, and on a centre west of Greenwich: both hid real faults.
- A new field in an answer breaks server tests that compare it whole: search `server/src/tests` for it first.
- After a squash merge a branch built on it conflicts with its own work: check that main holds what you sent, then keep yours.
- A success message followed by a reload is never read. Work that can partly fail ends on a screen that stays.
- An empty list has one meaning everywhere (`gives()`: no therapies ticked means all of them).
- A list that cannot be read again never replaces a good one with an empty one.
- A pull request runs only the `@smoke` browser tests. The others first run in the release: read that run for each new test.
- A sheet no test opens can be broken for weeks. The first frame draws before an effect has filled its state: never work a date out of "".
- The example centre closes on Indian holidays, so "yesterday" may hold no treatment.
- An Undo that puts back half is worse than none.
- A fault that is live is released alone, before the rest of the round; freeze merges until it is out.
- If a permission check refuses something, report it and do the rest.

**End.** Release (`docs/qa-plan.md`), roadmap, one line for each lesson: here if children need it, a test or check if it came twice. Archive the children. Report: what is live, scores before and after, what only the maintainer can do.
