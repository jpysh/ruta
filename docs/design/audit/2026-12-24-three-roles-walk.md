# Three roles on their links, 24 Dec 2026
**Simulated: Claude played all three on the example centre, 375 px, then at 200% text. No real person took part; seconds are guesses.** [Screens](../uat/2026-12-24-three-roles/).

| Job | Result | Taps | Sec |
|---|---|---|---|
| Lata: next treatment, room | done | 0 | 10 |
| Prepare, reading, Done | trouble | 5 | 60 |
| Partner missing; guest unwell | trouble | 3 each | 20 |
| Tomorrow; her class | done | 1; 0 | 15 |
| Same from paper | done, but no recording | 0 | 20 |
| Rao: seen, no change | done | 1 each | 5 |
| Change or standard plan | done | 4 | 40 |
| Interrupted while typing | gave up, text lost | | |
| Discharge summary | trouble | 2 | 180 |
| What a guest eats | gave up | 1 | 20 |
| Anna: details, passport | trouble | 2 | 120 |
| Dates; what to wear or not eat | gave up | | |
| Meals, classes | done | 0 | 20 |
| Changed time | trouble | 0 | |
| Feedback | done | 2 | 20 |

## Findings, worst first
`L` = `src/pages/LinkView.tsx`, `S` = `server/src/links.ts`.
1. **Unwell never reaches the doctor.** Lata reported Nisha; Rao's review offered "Seen, no change". Show reports on the round (`S`, `L`). [Hand-offs](https://www.jointcommission.org/resources/news-and-multimedia/podcasts/take-5-tackling-inadequate-hand-off-communication).
2. **SOS says "The centre has been told"**, but the admin sees only a number, and no room. Red strip on `AdminDashboard.tsx`; add the room (`dayCheck.ts`).
3. **Done works with "required" unticked, and for tomorrow.** Ask first; refuse future days (`S`).
4. **BP takes 13080 and 900/20.** Check the shape and range (`S`, `L`).
5. **Closing or reloading loses typing**: Rao's plan, Anna's passport. Keep a draft (`L`).
6. **An open link keeps the old time**, and a move is not marked. Reload on focus (`L`).
7. **Anna first reads "Nothing booked"** and fears a lost booking; her form is below the fold, her leaving date nowhere. Say "Treatments are set after you see the doctor" (`L`).
8. **No preparation.** "Ganesha" is not called a room; nothing on clothes or food. Say "Room Ganesha"; add a line per therapy (`kinds/ayurveda.ts`). [NHS: reading age 9 to 11](https://service-manual.nhs.uk/content/how-we-write).
9. **"Co-therapist not here" is listed last.** Add it to `COUNTS` (`dayCheck.ts`).
10. **Sent reports leave no mark** on the card (`L`).
11. **No way to ask** until reception's number is set (`Settings.tsx`).
12. **Summary stays "Draft"** after signing; say who makes it final. Put payment last (`DischargeForm.tsx`).
13. **Diet shows a name**, not meals (`S`).
14. **WCAG AA:** field borders are 1.6:1, [3:1 needed](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) (`kit.tsx`); Anna's fields lack [autofill purpose](https://www.w3.org/TR/WCAG22/#identify-input-purpose) (`L`).

## Leave alone
One-tap Seen with Undo; finished cards folding; the plain issue list; meal wording; the feedback question; the rota's oils, rooms and partners. Text contrast passes; 200% text fits.
