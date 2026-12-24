# Patients from a message, Excel, PDF or photo, 24 Dec 2026 (#1426)

`node scripts/uat-1426.mjs` at 375 x 812, made-up people, throwaway stack.

- `lists.png`: a pasted message, a row being fixed, an Excel file.
- `photo.png`: New patient before a photo, after one that could not be read, after a passport, and a photographed list.

**Passports.** 36 made-up photos through the phone screen: four people, each plain, tilted 3 and 5 degrees, on either side,
upside down, in shadow, blurred and far away.

| | Photos |
|---|---|
| Everything right | 27 |
| Number and dates right, name wrong or empty | 3 |
| Not read, and the app says so | 6 (3 in shadow, 2 turned, 1 far away) |
| Wrong number | 0 |

0.8 to 5.5 seconds each. An earlier version gave one wrong number (L read as 1, which the passport's check digit cannot
see), so the number must now also match the one printed on the page. Real, worn passports have not been tried.

**Size.** The app's image grew from 764 MB to 872 MB. The app's memory peaked at 371 MB while reading, file cache included,
and was 180 MB after.
