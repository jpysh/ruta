# The kind of centre, as built

24 Dec 2026, for #1453. The idea is in [centre kinds](2026-12-24-centre-kinds.md); this is what the setting does.

- **Asked** as the first field of Make it mine and of the empty-install wizard, and changeable in Settings, Centre and letterhead. Every existing centre is Ayurveda.
- **A kind is one file** in `server/src/kinds/`: therapies, rooms, diets, packages, starter courses, classes, and any reminder that starts differently. The scheduler, guard and replan never read it.
- **The example stays Ayurveda for everyone.** Picking another kind in Make it mine replaces its rooms and therapies with the kind's own list; the common therapies are ticked, the rest are one tick away.
- **Classes and meals** are offered unticked in Make it mine, for Ayurveda too: a wrong class on tomorrow's sheet is worse than a missing one.
- **Untouched gives way, edited stays.** A diet or package leaves only when it reads exactly as we wrote it and no patient, stay or starter course uses it. Changing the kind back brings the old lists back.
- **In Settings** the change never touches the centre's therapies, rooms or bookings.
- **No reminder differs for naturopathy:** it has doctors, reviews and discharge summaries. A kind without a doctor waits for the first one that needs it.
