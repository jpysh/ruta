# Done and readings say what happened
24 Dec 2026, from the three-roles walk (#1474). Decided by Claude, to confirm.

- **Done is refused while a required box is empty,** and the box is named. It cannot be ticked for a day still to come;
  a past day can, for the treatment nobody ticked last night. Unticking is always allowed.
- **An impossible reading is refused; an unusual one is asked about once,** "Is this right?". The phone and the server
  use the same file, `server/src/readings.ts`.
- **Impossible** follows the valid ranges of
  [MIMIC-Extract](https://github.com/MLforHealth/MIMIC_Extract/blob/master/resources/variable_ranges.csv), a hospital
  data set. Blood pressure is two numbers with the higher first, so "13080" is refused and "130 80" becomes 130/80.
- **Unusual** is what [NEWS2](https://www.rcp.ac.uk/media/a4ibkkbf/news2-final-report_0_0.pdf) (Royal College of
  Physicians) scores 3 on its own: systolic 90 or less or 220 or more, pulse 40 or less or 131 or more, oxygen 91 or
  less, temperature 35.0 or less or 39.1 °C or more.
- **Our own, with no published source:** a lower number of 120 or more, weight under 30 or over 250 kg.
- **Blood sugar is never asked about:** both units are in use and the app does not know which. Temperature takes °C or °F.
- Readings already saved are not touched, and a field the centre named itself is kept as typed.
