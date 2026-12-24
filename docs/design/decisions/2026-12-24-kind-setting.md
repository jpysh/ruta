# The kind of centre, as built

24 Dec 2026, for #1453. The idea is in [centre kinds](2026-12-24-centre-kinds.md); this is what the setting does.

- **Asked** as the first field of Make it mine and of the empty-install wizard, and changeable in Settings, Centre and letterhead. Every existing centre is Ayurveda.
- **A kind is one file** in `server/src/kinds/`: therapies, rooms, diets, packages, starter courses, classes, and the facts it starts with. The scheduler, guard and replan never read it.
- **The example stays Ayurveda for everyone.** Picking another kind in Make it mine replaces its rooms and therapies with the kind's own list; the common therapies are ticked, the rest are one tick away.
- **Classes and meals** are offered unticked in Make it mine, for Ayurveda too: a wrong class on tomorrow's sheet is worse than a missing one.
- **Untouched gives way, edited stays.** A diet or package leaves only when it reads exactly as we wrote it and no patient, stay or starter course uses it. Changing the kind back brings the old lists back.
- **In Settings** the change never touches the centre's therapies, rooms or bookings.
- **Two plain facts, each its own setting:** guests have their own treatments; a doctor sees guests. A kind sets both, and Settings changes either. Both are yes for Ayurveda and naturopathy, so nobody sees a difference today.
- **What follows them.** No doctor: reminders for reviews, plans, diets, arrival notes, follow-ups and discharge start off, and setup asks for no doctor or consultation room. No treatments: nobody is listed for having nothing booked, and setup asks for no room, therapist or therapy. A reminder the admin turned on or off stays as they left it.
- **Nothing follows the kind's name,** so a new kind is a data file. "Groups arrive together" becomes a third fact beside these two when retreats are built.
