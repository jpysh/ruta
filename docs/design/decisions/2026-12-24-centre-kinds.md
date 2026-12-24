# A centre says what kind it is

24 Dec 2026. The maintainer asked to open Ruta to centres beyond Ayurveda. This replaces "no other example until one signs up" (13 Oct). Research: `docs/design/audit/2026-12-24-other-centres.md`.

- **The kind is a starter pack, not a mode.** It is picked once at setup and brings the example, lists and words.
- **What the app does follows plain facts**, each changeable in Settings: guests have their own treatments; a doctor sees guests; groups arrive together for a fixed programme. A new kind is then a data file, not code. None changes what a booking may do.
- An existing centre is Ayurveda and sees no difference.
- One app, one database, one set of rules. A kind is a list of data and words, never a branch in the scheduler.
- Order: naturopathy, small destination spas, fasting, then shared programmes such as yoga, once classes carry a timetable with places.
- Nothing medical is invented: a pack holds treatments published by such centres, with example prices marked as examples.

## What the facts cover

| Shape | Kinds |
|---|---|
| Own treatments, with a doctor | Ayurveda, naturopathy, supervised fasting |
| Own treatments, no doctor | Destination spa, thermal baths, massage retreat |
| Shared programme, some own sessions | Yoga and surf, weight loss and fitness, stress and burnout, sleep, coached group retreats |
| Shared programme only | Meditation, silent retreats |

One idea serves the last two: a programme by day number, placed on a start date, that every guest in the group sees on one link and one sheet.

**Left out:** plant medicine such as ayahuasca (against the law in many countries, with real medical risk), addiction treatment and psychiatric care. Stress, sleep and group retreats are welcome as schedules; the app keeps no therapy notes for them.

## Sprints
Each is a few small pull requests, walked as that kind of centre before the next starts.

1. **Classes that can be trusted** (helps every centre): right weekday, room clashes, part overlaps, end date, shown on the guest's and therapist's links, no "nothing booked" for guests in a programme.
2. **Packs and naturopathy:** the first two facts, the pack's example and lists, setup without a doctor, purification apart from "once a stay".
3. **Words and spa:** guest or patient, departure or discharge, on screens, sheets and links; the spa example.
4. **Fasting:** diet stages counted from the start day, and a morning check round for the nurse.
5. **Programmes:** the shared timetable by day number, with places, teacher and room; packs for yoga, fitness, stress and sleep, and meditation.
6. **Shared places** (pools, saunas): no therapist, several guests at once. Only when a thermal centre asks.

Public claims about a kind wait until its walk passes.
