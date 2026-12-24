# From prescription to a booked week
24 Dec 2026. A plan, nothing built. Issue #1428.

## The idea
The doctor's paper becomes treatments and a diet in the app in under a minute, checked by a person before booking.

## What the evidence says
- **Handwriting cannot be trusted yet.** On 500 real Egyptian prescriptions pharmacists got 87.4% of medicine orders
  fully right; the best AI model got 1.6%. On 200 Indian ones the best of four models scored 58% on medicines.
  (arXiv 2612.11437, 2609.13280)
- **Printed text works.** In our test Tesseract read a typed sample fully. In a neat handwriting font it read "7 days"
  as "F Aays": the number we need most.
- **Therapy names can be matched without a library.** 30 spellings (Sirodhara, Kati Basti, Udwarthanam): 21 right,
  9 left for a person, none wrong. Expect less on new spellings.
- **Orders are fairly standard, but not fixed.** The National Institute of Ayurveda's protocols, mostly for children, give Yoga
  Basti as 8 days, classical Virechana about 15, and the diet after purification as 3, 5 or 7 days by result.
- **Ruta has most of it:** starter courses, Plan next week, purification diets, the doctor's round and written plan.

So the fast path is **choosing a standard plan**, not reading the paper. The photo is kept as proof.

## The flow
1. The doctor on their link, or the admin on the patient's card, taps **Add prescription**.
2. They choose a standard plan ("Back pain, 7 days"), or take a photo. Printed paper fills the lines; for handwriting the
   photo stays on screen above the plan list.
3. One check screen: therapies, days, diet, start date. Anything unsure is blank, never guessed.
4. **Book all** finds times, therapists and rooms. Undo takes back everything, the diet too.

## Rules
- Nothing is booked or printed until a person has checked it. It shows who prescribed and who entered it.
- The admin books from a signed paper; the doctor sees the plan on their next round (decided 24 Dec).
- Medicines, doses and amounts are typed by a person, never filled from a photo.
- Food limits always win over a plan's diet. The doctor's ruled-out therapies stay refused.
- Vamana and Virechana plans always need the doctor: their days depend on the patient.
- Photos stay on the centre's server and only the admin and doctors can see them.

## Rollout
| Stage | What | Go on when |
|---|---|---|
| 1 | Standard plans for the whole stay, up to 28 days, with a diet, named by the centre; choose, check, book | One centre books 10 stays, each under 60 s, none wrong |
| 2 | Keep the photo; fill from printed paper | #1426 is live; 9 in 10 printed lines right |
| 3 | Medicine list and times (s47) | Doctors ask for it |

Stage 1 starts now: 31 centres' sites show programmes of 7, 14, 21 and 28 days (what-centres-sell). The planner stops at 7
days today. Weekly reviews stay. Twenty real prescriptions, names covered, are still wanted before stage 2.

**Not planned:** AI reading of handwriting, a cloud reader, national health codes.

## Questions for a doctor
1. Which five plans cover most of your patients?
2. The app follows purification with five days of diet. Should it ask 3, 5 or 7?
3. How long must a prescription be kept? The rule was not found.
