# A centre's own words

24 Dec 2026, sprint 3 of `2026-12-24-centre-kinds.md`.

- Three choices in Settings, Centre details: Patient or Guest, Therapist or Teacher, Discharge or Departure. The kind sets the starting choice; a spa starts on Guest, Therapist, Departure.
- Fixed wording goes through `inWords()` (`src/lib/words.ts`, `server/src/words.ts`). It changes nothing for the usual words. Names and notes never go through it. No translation library.
- A kind's pack also holds the greyed examples in empty fields. A shared link's title and the AI assistant's instructions name Ayurveda only for an Ayurveda centre.

## Left as it was
- Private links (`LinkView.tsx`, `links.ts`) and the reminder names sent by `attention.ts`: another change was editing them. The reminder list in Settings is already worded on screen.
- "Doctor", "resident", "Consultation", "Therapies" and "Treatment".
- The AI assistant's tool descriptions, and the hosted-trial sign-up.
- Names a centre keeps: therapies, classes, diets.
