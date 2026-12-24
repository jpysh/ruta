# Sheets, 24 Dec 2026 (#1425)

`node scripts/uat-1425.mjs before|after` at 375 x 812, made-up people, throwaway stack. `before-after.png`, left to right:

1. New patient before (80% scrim, handle, no Close) and after (40%, Close, Discard once something is typed)
2. After a stray tap: kept, with **Open**
3. The menu before and after
4. Patient card, passport photo from the camera or the phone's pictures, date of birth typed with the age

| | Before | After |
|---|---|---|
| Opens in | 500 ms | 200 ms |
| Scrim | 80% | 40% |
| Close | there for a screen reader only | visible, 44 x 44 |
| Name after a stray tap | empty | kept |

200% text tests (`textCut`, `largeText`): 9 of 9 pass.
