# A 14 day stay from the patient's card (#1428)
24 Dec 2026, full example centre, a made-up patient. `node scripts/uat-1428.mjs`

| Step | Result |
|---|---|
| Card, Plan next week, Whole stay, Rejuvenation, Book all | Pass: 4 taps, 27 treatments and a review, 3 s with a script tapping |
| The same at 200% text | Pass: 4 taps, no sideways scroll |
| Undo | Pass: all 28 gone, the diet as before, the first consultation stays |
| A day with no free time (Weight) | Pass: named with its reason, "Book the other 26" |
| A rest day and a therapy ruled out | Pass: both named, left out of the starters |
| Printed day sheet, day 6 of the stay | Pass: treatments, therapists, rooms, diet and "No dairy" are there |

Planner, 28 days with two treatments a day on the full example data: under 1 s (9 to 17 s before the guard was asked
about patient, room and team separately).
