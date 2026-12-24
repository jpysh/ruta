# Roadmap

The one list of what is next. An issue is opened only when work starts. Update this file in the pull request that
finishes a line. Last reviewed 24 Dec 2026.

**Aim:** the easiest phone app for running a residential wellness centre: admin, therapist, doctor and guest, without training.

## Now
| Work | Where |
|---|---|
| Everyday faults: ID numbers, letterhead, shorter therapist sheets | line 1 below |
| Spa pack and the centre's own words | line 3 below |
| Starter packs, naturopathy first | #1453, [decision](design/decisions/2026-12-24-centre-kinds.md) |

## Next, in order
1. **Small faults seen in walks.** "No ID number" is red from the first minute: flag guests from abroad at once, others the day
   after arrival. Head, foot and hand treatments in the library follow the same-gender rule. Letterhead gets its own row.
   Current password asked once. One name for the booking slot. The therapist sheet prints on fewer pages.
   From the [three-roles walk](design/audit/2026-12-24-three-roles-walk.md): an open link does not reload when a time moves,
   nor mark the move; "Co-therapist not here" is listed last on the admin's day; a room is a bare name ("Ganesha"); a
   guest cannot message until reception's number is set; a discharge summary stays "Draft" after signing; details fields
   lack autofill hints; no therapy says what to wear until the centre writes it.
2. **Words by centre** (guest, teacher, departure) and the spa pack. Ayurveda examples still show in the therapy form,
   letterhead, first setup, discharge medicines and the shared link's title.
3. **Fasting pack** ([decision](design/decisions/2026-12-24-fasting.md)). Diet by day and the
   [morning check](design/decisions/2026-12-24-morning-check.md) are done.
4. **Programmes:** classes by day of stay, for yoga, surf, fitness, sleep and silent retreats ([decision](design/decisions/2026-12-24-programmes.md)).
   A centre without treatments still sees "no therapist is in", "Nothing booked" in red, a consultation on arrival, and a
   mostly empty sheet.
5. **From the best apps:** a free hour lists who has nothing that day; Search opens with arrivals and departures; one stay
   button that follows the stage.
6. **Lighter days** as well as pausing; treatments given against promised.

## Before each release
The simulated admin, doctor and therapist each do a day by reading only the screen. Two jobs given up block the release.

## Waits for real users
Off-site backup keys (#1394, #267). Notifications (#1329). Help bot (#1275). AI connector (#100). Screens that need a scroll (#1350).
Pools and saunas shared by several guests. Reading worn, real passports. Reading real printed prescriptions
(#1428): 34 of 38 lines right on made-up ones. A medicine list. Hourly backups that hold photos once a day, not 48 times.

## Settled, do not reopen
No doctor will review: published sources decide. No self-booking, payments, marketing, payroll or GST. No plant medicine,
addiction or psychiatric care. No handwriting read by AI. No native app. No offline saving, dragging or waitlist.
