# A centre says what kind it is

24 Dec 2026. The maintainer asked to open Ruta to centres beyond Ayurveda. This replaces "no other example until one signs up" (13 Oct). Research: `docs/design/audit/2026-12-24-other-centres.md`.

- One setting, the kind of centre, asked once at setup and changeable in Settings. It chooses the example, the starter lists, the words and which reminders start on. It never changes what a booking may do.
- An existing centre is Ayurveda and sees no difference.
- One app, one database, one set of rules. A kind is a list of data and words, never a branch in the scheduler.
- Order: naturopathy, then fasting, then small destination spas. Yoga last, when classes carry a timetable with places.
- Nothing medical is invented: a pack holds treatments published by such centres, with example prices marked as examples.

## Sprints
Each is a few small pull requests, walked as that kind of centre before the next starts.

1. **Classes that can be trusted** (helps every centre): right weekday, room clashes, part overlaps, end date, shown on the guest's and therapist's links, no "nothing booked" for guests in a programme.
2. **Kind and naturopathy:** the setting, its example and lists, setup without a doctor where the kind has none, purification apart from "once a stay".
3. **Words and spa:** guest or patient, departure or discharge, on screens, sheets and links; the spa example.
4. **Fasting:** diet stages counted from the start day, and a morning check round for the nurse.
5. **Fixed-date retreats:** a timetable by day number placed on a start date, with places, teacher and room.
6. **Shared places** (pools, saunas): no therapist, several guests at once. Only when a thermal centre asks.

Public claims about a kind wait until its walk passes.
