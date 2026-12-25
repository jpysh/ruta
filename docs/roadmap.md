# Roadmap

The one list of what is next. An issue is opened only when work starts. Update this file in the pull request that
finishes a line. Last reviewed 25 Dec 2026.

**Aim:** the easiest phone app for running a residential wellness centre: admin, therapist, doctor and guest, without training.

## Now
Nothing in flight.

## Next, in order
1. **Every sheet opens.** "New stay" blanked the app for weeks because no test opened it (25 Dec, #1561). List the sheets no
   browser test opens, and open each once, on a guest or centre with nothing filled in.
2. **Three wrong or doubled lines.** Next week says "Nothing ticked" when there is nothing to book (`CardSheets.tsx`, `NextWeekSheet`).
   The Log writes two lines for a guest removed and two for a stay shortened (`changeLog.ts`, `OWN_ROW`).
3. **The therapist's day and leave**, scored on the wow bar as the other jobs were: their link, Done, a reading, an issue, leave
   asked for and planned round.
4. **A doctor with bookings of their own** scrolls past the whole round to reach them. The order was chosen in #990: look
   again only if a real doctor trips on it.

## Before each release
A round of improvements follows `.claude/skills/sprint`. The wow bar holds for every job walked on 25 Dec: first hour,
the admin's day, the guest's card, the guest's link, the doctor's round and discharge.
The simulated admin, doctor and therapist each do a day by reading only the screen. Two jobs given up block the release.

## Waits for real users
Off-site backup keys (#1394, #267). Notifications (#1329). Help bot (#1275). AI connector (#100). Screens that need a scroll (#1350).
Pools and saunas shared by several guests. Reading worn, real passports. Reading real printed prescriptions
(#1428): 38 of 43 lines right on made-up ones; a newer open reader is a study of its own (#1532). A medicine list. Hourly backups that hold photos once a day, not 48 times.

## Settled, do not reopen
No doctor will review: published sources decide. No self-booking, payments, marketing, payroll or GST. No plant medicine,
addiction or psychiatric care. No handwriting read by AI. No native app. No offline saving, dragging or waitlist.
