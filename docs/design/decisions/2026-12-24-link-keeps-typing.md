# A private link keeps what was typed
24 Dec 2026, from the three-roles walk (#1474). Decided by Claude, to confirm.

- **A half-written plan and a guest's half-filled details survive closing the sheet and a reload.** Closing says "Not
  sent yet" and offers Open, as the admin's sheets do (2026-12-24-typed-is-kept.md). The row behind says it too.
- **Kept in the browser's session only (`src/lib/draft.ts`), for both.** The details hold a passport number and the plan
  is health data; therapists, doctors and families share phones. Closing the tab forgets it. Never localStorage.
- **Forgotten once sent.** Nothing half-written reaches the server.
- **A plan changed by someone else since is shown first,** with the same words as when it changes under an open sheet.
- "Seen, no change" is not offered on a row whose plan is typed and not sent: the two contradict each other.
