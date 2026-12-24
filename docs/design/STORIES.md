# The stories: the approved top 50 (7 Oct)

Screens are derived from these, not the other way round. Ranked by how often × harm to the centre if it fails × admin time saved (Task A, https://claude.ai/artifact/6fkpmwnJwgGQM4C7au77Bd); walked at 375×812 in Task B (https://claude.ai/artifact/UP2pKqiC2pakVGNvvBaVyv); both approved by the maintainer 7 Oct. Dropped: s31 stay statement, s39 offline sheet (the offline rule lives in DESIGN.md §6); s28 consent left out, unanswered. Rows marked after launch are the therapist, doctor and patient. Nothing is gated. The word is **patient** everywhere.

## The wow bar

Score every job 0, 1 or 2 on each line: 16 points. A job ships at **13 or more with no zero on time, facts or the sheet** (lines 1, 3, 6).

| # | Line | 2 | 1 | 0 |
|---|---|---|---|---|
| 1 | Time to done | Under the job's budget on a 375×812 phone (returning booking 30 s, new patient 60 s, print 10 s) | Within 1.5× | Over 1.5× |
| 2 | Typing avoided | Nothing the app knows is typed | One field that could be filled | Retypes known facts |
| 3 | Facts with no tap | Every fact the decision needs on the first view | One fact one tap away | Must open things to decide |
| 4 | No dead ends | Every refusal or empty state carries the way forward, filled in | Named but not filled | Text only, or a greyed button |
| 5 | Undo, or says what will happen | Undo for 5 s, or a consequence line before | One of the two, partly | Silent change |
| 6 | The printed sheet is right | Every change correct on paper (`pdftotext`) | Right but cramped or late | Wrong or missing |
| 7 | One-handed | All steps in the lower half | One top tap, with swipe-back | Needs two hands |
| 8 | Calm tone | Plain words, no alarm on a normal day | One noisy flag or word | Red for normal, jargon, jumping layout |

**Time to done** (touch keystroke-level model; confirm with a stopwatch): `seconds ≈ taps × 0.5 + typed characters × 0.3 + decisions × 1.35 + waiting`. Taps (`tapCount.spec.ts`), decisions per job (≤ 3), 44×44 targets and contrast are reported beside it, not scored.

## The ranked list

Have / Partial / Missing is Task A's; the verdict, time and wow score are Task B's walk (7 Oct, before the Audit track fixes).

| Rank | Story | Have | Task B | Time | Wow |
|---|---|---|---|---|---|
| 1 | s1 Morning glance: is today OK, and what needs me? | Have | Friction | ≈5 s | 13/16 |
| 2 | s2 Fix the day when a therapist or room drops out | Have | Fail | never done | 8/16 |
| 3 | s3 Print or share the day sheet | Have | Pass | ≈3 s | 15/16 |
| 4 | s4 Book or move a treatment | Have | Pass | ≈6 s | 16/16 |
| 5 | s5 Review a patient's week and plan the next | Have | Friction | ≈4 s | 15/16 |
| 6 | s6 Share the day with staff by private link and WhatsApp | Have | Friction | ≈4 s + paste | 13/16 |
| 7 | s7 Add an arriving patient | Have | Pass | ≈7 s + name | 15/16 |
| 8 | s8 Doctor's consultation on arrival and the daily round | Partial | Friction | — | 13/16 |
| 9 | s9 Form C ready within 24 hours for a foreign guest | Missing | Missing | — | — |
| 10 | s10 Record a therapist's leave | Have | Fail | ≈6 s, then stuck | 12/16 |
| 11 | s11 See who is in and when, and fix a gap | Partial | Pass | ≈2 s | 15/16 |
| 12 | s12 Panchakarma order is kept | Partial | Friction | ≈8 s | 15/16 |
| 13 | s13 Two-therapist and same-gender pairs held everywhere | Have | Pass | ≈4 s | 15/16 |
| 14 | s14 Kitchen gets the day's meals | Partial | Friction | — | 12/16 |
| 15 | s15 Find a patient or a fact | Have | Friction | ≈3 s | 14/16 |
| 16 | s16 Set or change meals, by date | Have | Pass | ≈4 s | 15/16 |
| 17 | s17 Week ahead: arrivals, departures and empty days | Partial | Friction | — | 13/16 |
| 18 | s18 Arrival steps checklist | Partial | Friction | — | 14/16 |
| 19 | s19 Change a stay | Have | Pass | ≈4 s | 15/16 |
| 20 | s21 Day visitors and outpatients | Have | Pass | ≈7 s | 16/16 |
| 21 | s22 See and undo what changed | Have | Fail | — | 11/16 |
| 22 | s23 Medicines on the sheet and to take home | Partial | Friction | — | 13/16 |
| 23 | s24 Discharge a patient | Have | Pass | ≈3 s | 16/16 |
| 24 | s20 Room numbers and occupancy | Have (8 Oct, #456) | Missing | — | — |
| 25 | s25 Passport or ID scan fills the patient | Have (24 Dec, #1426) | Missing | — | — |
| 26 | s26 Choose or change accommodation | Partial | Pass | ≈2 s | 16/16 |
| 27 | s27 Prakriti and structured vitals | Partial | Friction | — | 12/16 |
| 28 | s29 Arrivals' details before they come | Missing | Missing | — | — |
| 29 | s30 Choose or change a package | Have | Pass | ≈2 s | 16/16 |
| 30 | s32 Follow-up after discharge | Partial | Friction | — | 14/16 |
| 31 | s33 Classes and events (yoga, prayer) | Have | Pass | ≈2 s | 16/16 |
| 32 | s34 Re-book a returning guest | Partial | Fail | — | 11/16 |
| 33 | s35 Records for an inspection | Missing | Friction | — | 13/16 |
| 34 | s36 Set up the centre the first time | Have | Pass | not walked | — |
| 35 | s37 Therapy catalogue | Have | Pass | ≈2 s | 16/16 |
| 36 | s38 Settings and attention rules | Have | Friction | ≈2 s | 15/16 |
| 37 | s40 Patient feedback and stories | Missing | Missing | — | — |
| 38 | s41 Therapist sees their day and marks done (after launch) | Partial | Friction | — | 14/16 |
| 39 | s42 Therapist records vitals and checklist (after launch) | Have | Pass | ≈10 s | 16/16 |
| 40 | s43 Therapist raises an issue (after launch) | Have | Pass | ≈3 s | 16/16 |
| 41 | s44 Therapist asks for leave (after launch) | Missing | Missing | — | — |
| 42 | s45 Doctor's round list and plan (after launch) | Partial | Friction | — | 13/16 |
| 43 | s46 Doctor fills the discharge summary (after launch) | Have | Pass | — | 16/16 |
| 44 | s47 Doctor prescribes from a medicine list (after launch) | Missing | Missing | — | — |
| 45 | s48 Patient sees their day and meals (after launch) | Have | Friction | — | 13/16 |
| 46 | s49 Patient fills their details before arrival (after launch) | Missing | Missing | — | — |
| 47 | s50 Patient gives feedback (after launch) | Missing | Missing | — | — |
| 48 | s51 Add or change a guest room (8 Oct, #559) | Have | walked 8 Oct | ≈10 s for six rooms | scored in the PR |
| 49 | s52 Print the guest rooms sheet (8 Oct, #559) | Have | walked 8 Oct | ≈3 s | scored in the PR |
| 50 | s53 Take a guest room out of use for some days (8 Oct, #563) | Have | walked 8 Oct | ≈10 s | scored in the PR |

### Third walk, 8 Oct (fresh trial centre, 375×812; a Sydney centre across its midnight)

Walked from a new trial centre built through the sign-up, the library and the Team sheets, at 18:10 to 20:30 IST (after closing). Score is before the fixes → after them; a story under 13 got one issue.

| Story | Wow | What the walk found | Issue |
|---|---|---|---|
| s6 Share by link and WhatsApp | 14 | Team, person, Share link, Send on WhatsApp: the phone and the line are filled in | none |
| s12 Order of a purification | 14 → 15 | warning right; only offered Book anyway | #528 |
| s15 Find | 13 → 14 | a guest room or a country found nobody | #525 |
| s20 Rooms tonight | 15 | read at a glance | none |
| s23 Medicines | 13 → 14 | the card's medicine retyped in the discharge summary | #524 |
| s37 Therapy catalogue | 15 → 16 | the before-a-purification rule was invisible | #528 |
| s38 Attention rules | 14 → 15 | Settings count wrong; an off rule said it counts | #526, #527 |
| s41 Therapist marks done | 12 → 14 | no Done tap | #559 |
| s42 Vitals | 14 | BP needs the full keyboard for the slash; the rest is a keypad | none |
| s43 Raise an issue, SOS | 13 → 16 | an SOS was grey, not counted, and invisible off the day | #521, #537 |
| s45 Doctor's round | 12 → 14 | the review sheet showed no facts; no way to plan with no review booked | #530, #523 |
| s46 Discharge from the link | 14 → 15 | medicines retyped; a bare '· ·' in the footer | #524, #542 |
| Other timezone | pass | Sydney at 23:57 to 00:01: the day, Print, the count and the links flip on the centre's clock; a guest's link read the phone's clock | #529 |
| First day | n/a | a therapy no room could host read 'Nothing is free…'; + after closing opened on the finished day | #544, #546 |

### Fourth walk, 8 Oct (a fresh Prague trial, 375×812, built from the sign-up through the wizard and the Get started lists)

Score is before the fixes → after them; a story under 13 got one issue. The midnight line is in the PR that closes the walk.

| Story | Wow | What the walk found | Issue |
|---|---|---|---|
| First day (sign-up, wizard, Get started) | 12 → 15 | the wizard asked for the name typed at sign-up and started the timezone on India; reloading the sign-up page after the centre was ready left a spinner and no way in | #577, #588 |
| s8 Consultation on arrival, the round | 16 | a new patient is booked at once; a returning guest was not (see s34) | #575 |
| s9 Form C from the guest's own details | 11 → 15 | the guest was told 'All filled in' with no visa asked; the card said only 'Due by' | #576 |
| s14 Kitchen sheet | 15 | counts by plan per meal; one patient's own meal listed under 'Their own' | none |
| s16 Meals by date | 14 | the change shows on the kitchen sheet; the day starts on today even after closing | none |
| s17 Week ahead | 12 → 14 | '−6' under the 21st, and 'Nothing booked on this day' | #583 |
| s18 Arrival checklist | 15 | each item opens its field; the package nearest the stay is ticked and one tap saves it | none |
| s22 Log and undo | 13 | readable; no Undo on a Log row (Undo is on the toast after the edit, #562) | none |
| s24 Discharge with medicines | 15 | the take-home medicine, the diagnosis and the signature print | none |
| s29/s49 Guest fills their own details | 14 → 15 | three taps, nothing typed that the app knew | #576 |
| s32 Follow-up on WhatsApp | 14 | 'Open card', the row, then Send: three taps from the inbox | none |
| s33 Events | 16 | the yoga class prints on the sheet and the therapist's rota | none |
| s34 Re-book a returning guest | 11 → 14 | New stay booked no consultation and its toast did not say 'added' | #575 |
| s35 Records for a month | 14 | each stay, its discharge number and the treatments counted | none |
| s40 Leaving-day question | 15 | 'Not good' with a line counts on the pill | none |
| Backups, Load a centre, People with access | pass | a loaded centre did not sign the old session out; a switched-off person kept 12 hours | #574 |
| Any screen under heavy use | pass | the server's 'too many requests' showed an empty centre | #578 |
| Leave and one day's meals in the evening | pass | after closing both opened on today's finished day (the meals sheet used the phone's date) | #586 |
| An admin's phone in another zone than the centre (a New York centre from New York, Prague, Auckland) | pass | a full-day leave was saved a day early west of UTC; a chosen day showed the day before on a phone east of the centre; today's leave sat under Past | #597, #599, #601 |
| A massage studio's first day | pass | the library offered only Ayurvedic names and no door to a therapy of one's own; the day sheet still groups by 'No diet plan' (open question, not a defect) | #595 |

### Fifth walk, 9 Oct (a fresh New York trial, 375×812, from an Auckland phone for the whole walk)

Score is before the fixes → after them; a story under 13 got one issue. Every PDF was read with pdftotext.

| Story | Wow | What the walk found | Issue |
|---|---|---|---|
| First day (wizard from an Auckland phone) | 11 → 15 | the timezone list had 19 zones; Auckland was not one, and the wizard silently started on India | #606 |
| s2 A therapist drops out of a two-therapist pair | 14 → 15 | the plan names the new pair ("Dev and Esh, same time") and moves it days later when no one of the right gender is free; History read "Therapist changed from Chandan to Dev" | #622 |
| s5 Plan next week with a real week of history | 15 | Abhyanga and Shirodhara repeated, Book all 9, Undo | none |
| s10 Leave with undo | 11 → 15 | delete asked "Delete this timeoff?", said "Deleted" with no Undo; a 4-day leave planned only its first day and went quiet | #608, #620 |
| s12 Order of a purification | 15 | the warning, "Book Fri 9 Oct instead", the sheet reads right | none |
| s13 Pairs and same-gender on the printed sheets | 15 | "with Bina", "NO THERAPIST" on the day it is not covered, nothing booked against the rules | none |
| s21 Day patients | 12 → 15 | the kitchen sheet cooked for a day patient ("6 staying"); "in house" counted them | #607 |
| s25 Passport photo | 12 → 14 | the photo showed in Form C but not beside the number in Details | #610 |
| s26 Choose a guest room | 14 → 15 | three taps to "Trishul House · T1"; every price read "Rs" in a New York centre | #609 |
| s27 Vitals | 14 | the therapist's BP appears on the card as "Readings" | none |
| s45 Doctor round to a plan | 12 → 14 | after the plan, a new patient's week was one therapy at a time through the booking sheet | #611 |
| Private links of staff | 12 → 15 | "Free trial: 30 days left" above a therapist's and a doctor's link | #618 |
| Guest rooms out of use (re-run after #565) | 13 → 15 | the sheet read "1 bed free · out of use" for a room with a guest in it | #624 |
| An Auckland phone, a New York centre | pass | at 07:30 New York (Auckland's next day) the day, the Menu and the Leave sheet kept to the centre's Friday | none |

## Each story

Format: **Outcome** · **Trigger** · **First view** · **Wow** · **Fix** (the Audit track issue, or the smallest first step).

**1. s1 Morning glance: is today OK, and what needs me?.** Outcome: I know in 3 seconds whether I must act. Trigger: Opening the app, every morning and between jobs. First view: The Menu's count, or none. Wow: A calm day, or one sentence per problem with its fix as the button. Fix: #418 inbox grouped by cause, opened from the loaded check.

**2. s2 Fix the day when a therapist or room drops out.** Outcome: Everyone affected still has a treatment, and I can undo it. Trigger: A therapist calls in sick; a room floods. First view: Who, what breaks, and the whole plan as a preview. Wow: Two taps, about 6 s, the sheet right on paper. Fix: #409 planner reads weekly hours.

**3. s3 Print or share the day sheet.** Outcome: The notice board shows the right day. Trigger: Evening for tomorrow; morning after changes. First view: Menu, Print. Wow: Under 10 s to a correct PDF. Fix: 'Fix N first' on the toast when problems remain (#424).

**4. s4 Book or move a treatment.** Outcome: The patient has a treatment at a free time, and I stayed in control. Trigger: Doctor's round, a guest's request. First view: One sheet, search at the bottom, five suggestions. Wow: Returning patient in 4 taps, nothing typed. Fix: None.

**5. s5 Review a patient's week and plan the next.** Outcome: After the review, next week is booked and no day is empty by accident. Trigger: Weekly review, per patient. First view: Next days and the doctor's note on the card. Wow: Card, Plan next week, Book all: 3 taps for 7 days. Whole stay: Plan next week, Whole stay, a starter, Book all: 4 taps for up to 28 days (#1428). Fix: #420 a starting week on day 1.

**6. s6 Share the day with staff by private link and WhatsApp.** Outcome: Each therapist knows their day without calling the office. Trigger: Morning and after any change. First view: Team row, Share link. Wow: One tap to send; the link always shows the current day. Fix: #413 Send on WhatsApp and Copy link.

**7. s7 Add an arriving patient.** Outcome: The patient is in, with a consultation booked, nothing forced. Trigger: Arrival at the desk, or a booking by email. First view: + on Patients, four fields. Wow: Under 60 s with the name; consultation already on the sheet. Fix: #424 toast at the top with Undo.

**8. s8 Doctor's consultation on arrival and the daily round.** Outcome: Every patient sees the doctor on day 1 and the round covers everyone. Trigger: Arrivals, and each morning's round. First view: The doctor's list for today. Wow: The round list prints itself. Fix: #423 Round on the doctor link.

**9. s9 Form C ready within 24 hours for a foreign guest.** Outcome: Every foreign guest is reported on time. Trigger: A foreign patient arrives. First view: Inbox item with the deadline. Wow: Every field filled; copied into the FRRO site in under 2 minutes. Fix: #415 nationality, visa, a due-by rule.

**10. s10 Record a therapist's leave.** Outcome: The leave is recorded and the day replanned if I want. Trigger: A leave request or a sick call. First view: Leave, +, who and dates, the consequence line. Wow: 4 taps; the replan opens filled in. Fix: #409; then people first in the picker (#424).

**11. s11 See who is in and when, and fix a gap.** Outcome: For any day I know who is in and where cover is thin. Trigger: Planning the week; before granting leave. First view: Team with the week strip. Wow: The gap line names hours and offers the fix. Fix: None.

**12. s12 Panchakarma order is kept.** Outcome: No therapy happens before the patient is prepared for it. Trigger: Booking or planning a purification patient. First view: A warning line in the booking sheet. Wow: The sheet says what the course needs and offers the order. Fix: #419 warn on before-purification after the purge.

**13. s13 Two-therapist and same-gender pairs held everywhere.** Outcome: A Pizhichil always has two trained therapists of the right gender. Trigger: Any booking or replan. First view: Nothing; the rule holds. Wow: Never seen; never wrong. Fix: Say why in the line (#424).

**14. s14 Kitchen gets the day's meals.** Outcome: The kitchen cooks the right thing for each patient. Trigger: Evening for tomorrow, after the round. First view: A kitchen page in the print menu. Wow: One A4: counts by plan per meal, then exceptions. Fix: #414 Kitchen sheet.

**15. s15 Find a patient or a fact.** Outcome: I find who or what I need in seconds. Trigger: A phone call, a question at the desk. First view: Search from the Menu. Wow: Two taps and three letters; the fact on the row. Fix: #412 patients first in typed results.

**16. s16 Set or change meals, by date.** Outcome: The kitchen cooks the right thing on each day. Trigger: After the doctor's visit. First view: Diet on the card. Wow: 3 taps; the sheet shows the change. Fix: Medication line wraps (#424).

**17. s17 Week ahead: arrivals, departures and empty days.** Outcome: I know what this week brings before it comes. Trigger: Monday morning, an enquiry. First view: The week strip with counts. Wow: In and out as two numbers under each day. Fix: #421.

**18. s18 Arrival steps checklist.** Outcome: Nothing a new patient needs is forgotten. Trigger: Each arrival. First view: Checklist bar on the card. Wow: '3 of 5 ready', each item opening its field. Fix: #422.

**19. s19 Change a stay.** Outcome: The dates are right and what followed them is tidy. Trigger: Guest extends or leaves early. First view: Stay on the card. Wow: 3 taps with a consequence line. Fix: None; date picker walked by hand (#425).

**20. s21 Day visitors and outpatients.** Outcome: A non-resident is booked like anyone else. Trigger: Walk-in or phone. First view: Add with Stays on site off. Wow: Same as an arrival, no room asked. Fix: None.

**21. s22 See and undo what changed.** Outcome: I can see who changed what, and put it back. Trigger: Something looks wrong on the sheet. First view: Log from Team. Wow: The change in words and its Undo on one row. Fix: #411 log every write.

**22. s23 Medicines on the sheet and to take home.** Outcome: Each patient gets the right medicine, on time. Trigger: Doctor changes a medicine. First view: Medication on the patient's page. Wow: Prints beside the patient's row. Fix: Wrap the line (#424); times after s47.

**23. s24 Discharge a patient.** Outcome: The summary prints, complete or not. Trigger: Leaving day. First view: Discharge bar on the card. Wow: 2 taps; blank lines to write by hand. Fix: None.

**24. s20 Room numbers and occupancy.** Outcome: I know who sleeps where and what is free. Trigger: Arrivals, enquiries, housekeeping. First view: Rooms by night. Wow: Free rooms in one glance. Fix: First step: a read-only 'Rooms tonight' list.

**25. s25 Passport or ID scan fills the patient.** Outcome: No passport is ever typed. Trigger: A guest with a passport arrives. First view: Scan passport on the add sheet. Wow: Point, check five fields, Add: under 20 s. Fix: First step: a photo kept on the patient.

**26. s26 Choose or change accommodation.** Outcome: Where the patient stays is recorded. Trigger: Arrival or a room move. First view: Accommodation on the card. Wow: Preselected from the package. Fix: None.

**27. s27 Prakriti and structured vitals.** Outcome: The doctor's assessment and readings are in one place. Trigger: Consultation; each treatment. First view: Doctor section on the card. Wow: Pulse and BP as a small trend. Fix: No '120/80' placeholder (#424); prakriti chips later.

**28. s29 Arrivals' details before they come.** Outcome: The guest fills their own details before arrival. Trigger: A booking is confirmed. First view: Send link from the new patient. Wow: Admin types nothing. Fix: First step: detail fields on the patient link before arrival.

**29. s30 Choose or change a package.** Outcome: The package is recorded and changeable. Trigger: After consultation. First view: Package on the card. Wow: 2 taps. Fix: None.

**30. s32 Follow-up after discharge.** Outcome: The guest hears from the centre when the doctor said. Trigger: Follow-up date passes. First view: Inbox item on the day. Wow: One tap to WhatsApp a prepared message. Fix: A 'Follow-up due' rule.

**31. s33 Classes and events (yoga, prayer).** Outcome: Classes are on the sheet and block the teacher. Trigger: Weekly pattern. First view: Events from Team. Wow: Set once a week; prints. Fix: None.

**32. s34 Re-book a returning guest.** Outcome: A returning guest starts where they left off. Trigger: A former guest books again. First view: Search, the old card, New stay. Wow: Previous plan offered as the start. Fix: #412, then 'New stay' on a past card.

**33. s35 Records for an inspection.** Outcome: I can hand over records when asked. Trigger: Inspection or audit. First view: Settings, Export records. Wow: One readable file per month. Fix: A 'Records for a month' PDF.

**34. s36 Set up the centre the first time.** Outcome: A new centre runs on day one. Trigger: Install. First view: Setup wizard. Wow: Under 10 minutes to a printable first day. Fix: None found.

**35. s37 Therapy catalogue.** Outcome: Every therapy carries its rules. Trigger: New therapy offered. First view: Therapies from Team. Wow: Add from the library, rules prefilled. Fix: None.

**36. s38 Settings and attention rules.** Outcome: The app fits the centre. Trigger: Setup or a policy change. First view: Settings rows that say their state. Wow: Each rule one switch. Fix: Open every day by default (merged as #398).

**37. s40 Patient feedback and stories.** Outcome: I hear what guests thought. Trigger: Leaving day. First view: Patient link. Wow: One question, read in the inbox weekly. Fix: First step: one question on leaving day.

**38. s41 Therapist sees their day and marks done (after launch).** Outcome: The therapist knows their day; the office knows it happened. Trigger: Each treatment. First view: Therapist link. Wow: One tap per treatment. Fix: Done per treatment; 'Day off' on a day off (#424).

**39. s42 Therapist records vitals and checklist (after launch).** Outcome: Readings are recorded where they happen. Trigger: After a treatment. First view: Therapist link. Wow: Numbers on a keypad, 10 s. Fix: None.

**40. s43 Therapist raises an issue (after launch).** Outcome: The office hears of a problem at once. Trigger: Something is wrong in the room. First view: Therapist link. Wow: One line lands in the inbox. Fix: Send one by hand (#425).

**41. s44 Therapist asks for leave (after launch).** Outcome: Leave reaches the rota without a phone call. Trigger: Planning time off. First view: Therapist link. Wow: Request lands with Approve and plan. Fix: 'Ask for leave' on the link.

**42. s45 Doctor's round list and plan (after launch).** Outcome: The doctor sees who to see and writes the plan once. Trigger: Morning round. First view: Doctor link. Wow: Ten unchanged patients in ten taps; a changed plan reaches the admin as one row to book from. Fix: #423, #1436.

**43. s46 Doctor fills the discharge summary (after launch).** Outcome: The summary is the doctor's own words. Trigger: Leaving day. First view: Doctor link. Wow: Fields prefilled from the stay. Fix: None.

**44. s47 Doctor prescribes from a medicine list (after launch).** Outcome: Medicines are written once, the same way. Trigger: Consultation. First view: Doctor link. Wow: Pick from the list, dose chips. Fix: A medicine list in Settings.

**45. s48 Patient sees their day and meals (after launch).** Outcome: The guest knows where to be. Trigger: Each morning. First view: Patient link. Wow: Today's times, room and meals. Fix: Show meals with no treatment.

**46. s49 Patient fills their details before arrival (after launch).** Outcome: The guest arrives already registered. Trigger: Booking confirmed. First view: Patient link. Wow: Five questions and a photo. Fix: Covered by s29.

**47. s50 Patient gives feedback (after launch).** Outcome: The centre learns what to keep. Trigger: Leaving day. First view: Patient link. Wow: One tap and an optional line. Fix: Covered by s40.

**48. s51 Add or change a guest room (8 Oct, #559; decided by Claude, to confirm).** Outcome: The rooms patients sleep in are the centre's own, and a new or renamed room is right the same minute. Trigger: Setting up; a room added, renamed, given a second bed, or taken out. First view: The Guest rooms screen, whose + says "Add guest rooms". Wow: Names in one field ("T1–T6" adds six), the type and beds below it, the foot says "Add the guest rooms"; a room is changed from the screen's "Guest rooms · Names and beds" line, and a room with past stays is retired, never lost. A centre with no accommodation type is sent to add one, never stopped. Fix: Moving a room to another type waits until a centre asks.

**49. s52 Print the guest rooms sheet (8 Oct, #559; decided by Claude, to confirm).** Outcome: Housekeeping has a page for the day, as the kitchen and the therapists do. Trigger: Each morning, or the evening before. First view: The print toast's fifth sheet, "Guest rooms sheet", shown only to a centre with guest rooms. Wow: One A4: counts (to make up, arriving, staying on, free), the rooms to make up first because someone arrives into them, then each type's rooms in walking order with a tick box where there is something to do. Fix: Housekeeping notes and cleaned or dirty status wait until a centre asks.

**50. s53 Take a guest room out of use for some days (8 Oct, #563; decided by Claude, to confirm).** Outcome: A room with no electricity is never given to a guest, and a guest already in it is not forgotten. Trigger: Something is wrong with a room. First view: the room's edit sheet, "Out of use for some days", listing the days already marked (Leave is people only since #671). Wow: From, To, reason; a line says who is in the room then; one foot, "Mark the room out of use", with Undo. Never offered after that: greyed with its reason in pickers, "Out" on the Guest rooms screen, "Out of use" on the sheet; a guest already in it is raised in What needs you with their card one tap away. Fix: Part days and weekly repeats are not offered for a guest room.

