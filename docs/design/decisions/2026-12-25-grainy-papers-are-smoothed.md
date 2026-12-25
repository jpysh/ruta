# A grainy photo of a prescription is smoothed before it is read
25 Dec 2026, decided by Claude. Adds to 2026-12-24-fill-from-printed-paper.md.

**Why.** One made-up paper, grainy and in shadow, took 23 seconds. Nearly all of it was the first of Tesseract's two readings:
its local threshold turned the grain into thousands of specks. The phone gives up on a busy server after about 7 seconds.

**Decision.** The phone measures how grainy the picture is. Above a limit, each dot becomes the average of the nine around it
before the picture is sent. Any other picture is sent as it was.

**Only a filled line proves which way up the page is.** Grainy papers on their side can read as gibberish with an "x 3" in it.
That was taken for a line to show a person, so the phone stopped turning and the real lines were never seen. It now goes on
through all six turns until one fills a line. A page where nothing can be filled takes up to three turns longer.

**Measured** with `scripts/uat-1428-read.mjs` on the maintainer's Mac, phone and server together. No line was wrong, before or after.

| | Before | After |
|---|---|---|
| The slow paper | 23.4 s | 6.6 s |
| The slow paper, three other patterns of grain | 28 to 33 s | 2 to 5 s |
| 15 papers: lines right, of 43 | 37 | 38 |
| Four grainy papers, three other patterns: right, of 30 | 21 | 26 |
| The same: printed lines never shown | 3 | 0 |

Other papers take as long as before. A grainy one on its side still takes 9 to 11 seconds, because it needs five turns. One
line of the grainy small print, filled before with one of the patterns, is now left for a person.

**Not chosen.**
- Skipping the second reading when the first finds nothing. The slow paper's first reading always finds something, and on one
  picture only the second saw the therapies.
- A 3x3 median. As fast, but it read fewer lines on the slow paper, and costs the phone more.
- Smoothing or shrinking every picture.

**Not tried.** Real photos and real prescriptions. The limit comes from made-up grain, where plain pictures measure 0 and grainy
ones 8 to 18. A newer open reader is a study of its own (#1532).
