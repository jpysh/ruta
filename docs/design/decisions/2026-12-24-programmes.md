# A programme is classes by day of stay

24 Dec 2026, sprint 5 of [centre kinds](2026-12-24-centre-kinds.md). Decided by Claude, to confirm.

## What published timetables say
- **Most days repeat; the first and last differ.** [A silent week](https://imcw.org/wp-content/uploads/2022/09/Retreat-Schedule-FLL-2022-FLL2022-1.pdf): opening ceremony, six like days (movement on three), closing ceremony. [A sleep-yoga weekend](https://menla.org/retreat/yoga-nidra-winter-solstice-retreat/) has the same shape.
- **Some days stand out.** [Surf](https://bodhisurfyoga.wetravel.com/i/68b1f1ea520f7fd7e7c6bc07): a free Wednesday, a closing circle on day 7. [Fitness](https://www.khanomyoga.com/YogaFitnessWellnessRetreat): a trip on day 4, cooking on day 5.
- **Silence is a span.** [Vipassana](https://www.dhamma.org/en/about/code) keeps it until the morning of the last full day.
- **Leaders and size.** One or two named leaders; [up to 10](https://retreat.guru/events/11034-45/7-day-yoga-vacationretreat-in-rishikesh-india-6-nights-7-days) or [5 to 12](https://bookretreats.com/r/7-day-iyengar-yoga-immersion-in-portugal) guests. The first lets guests choose their date.
- **Attendance** is [expected of everyone](https://sivananda.org/yoga-vacations) in some houses.

No stress retreat's day-by-day timetable could be opened.

## Decided
- **Two numbers on a class** (`ProgramEvent`), first and last day of stay; no new table. Day 1 is arrival; -1 is the last day, -2 the day before. "Day 2 to the day before last" fits any length. Empty means as today.
- **The form gains one choice, "By day of stay"**: first day, last day, or from one day to another. "Silent from noon" is a class, "Silence begins", at 12:00 on day 2.
- **Arriving any day:** days count from each guest's own arrival. The class runs when someone in house is on that day, for them only.
- **Arriving together:** days count from the group's dates: its held rooms, else the arrival most of its guests share. A late guest joins on the group's day.
- **A group follows the centre's timetable** unless it has day-numbered classes of its own; then only those. They can be copied from an earlier group.
- **Nothing is stored per guest.** The server works out each day's classes from the stays, so a moved or longer stay needs no repair.
- **One function turns these into ordinary dated classes** before any rule reads them. Leader and room are then taken, and the day check, links and sheets follow the rules they have.
- **It replaces an overlapping daily class only for its own guests.**
- **Shown** with "Day 2 of 7" on the guest's link, with the number of guests on the leader's, and on the printed sheet.

## Left out
- **Places.** The group is the limit, and rooms already cap it. Add them when a centre splits a group. This changes "with places" in centre kinds.
- Two programmes at once for guests outside a group: give those guests a group name.
- Attendance, sign-up, waiting lists, weather swaps, a silent mode, programme prices.
