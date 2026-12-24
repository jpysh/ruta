# The doctor's round covers everyone in house
24 Dec 2026, #1436. Decided by Claude from published standards, to confirm.

- **Everyone in house is listed**, reviews due first, then today's reviews, then the rest. The AYUSH minimum standards ask
  for a reassessment of admitted patients at least daily. A guest leaving today and a companion are not on it.
- **"Seen, no change" is one tap.** The row stays where it is, so the next tap is never on the wrong patient. Undo is on
  the message that follows, and in the patient's sheet for the rest of the day.
- **Each visit keeps the doctor's name, the day and the time**, as NABH asks of an order. It is a row in the change log
  (`AuditLog`, action `round`), which backups and the centre's export already carry, so no new table was needed.
- **Another doctor's booked guest has no one-tap button**, only the row; opening it offers the same choice.
- **A visit is not the weekly review.** The review stays due until a consultation is booked.
- **The admin gets one row**: "Dr X changed 3 plans". Shown one by one, each opens Plan next week with the doctor's words.
  It goes when a treatment is booked, cancelled or swapped for that patient, or after a week. A new time or therapist does
  not clear it. The rule is in Settings, What needs you, and can be switched off.
- **Nothing is booked by itself.** The admin books.
- **Undo never overwrites the desk.** If the plan was edited since, it says so and changes nothing.
- **A save never overwrites a newer plan.** The screen sends the text it started from. If the desk or another doctor wrote
  since, nothing is saved, the newer plan is shown and what the doctor typed stays on screen.
