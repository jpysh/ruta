# Search finds staff, classes, diet plans, screens and settings

25 Dec 2026, decided by Claude, agreed by the lead session.

- Under the patients come staff, each with today's hours or that they are away, so the usual question needs no tap. The words are the server's, as on the Staff screen.
- Then classes still to come, then diet plans by name, then screens and settings. A tap opens the person, the class, the sheet or the screen.
- Screens are one short fixed list in `SearchScreen.tsx` with a few everyday words each ("logo", "holidays"). It is matched from three letters, in the browser. A new Settings sheet adds a line there.
- Upcoming, Past and All show only when there are bookings to sort.
- When nothing at all matches, Search offers a new patient with that name.
