# Make it mine ends on a result, and keeps its draft in the tab

25 Dec 2026, UX sprint, decided by Claude with the lead session.

Make it mine used to finish with a toast that a page reload wiped after 0.4 seconds, so guests who were not added could go unnoticed. It now ends on a screen that names anyone not added and why, with Try again, names anyone without a consultation, and offers one main button: print the sheets for the first day someone is here. With no guests the main button opens tomorrow, as there is nothing to print.

What is typed is kept in sessionStorage, never localStorage, because it holds guests' names. It is cleared on finishing and on Not now. The step is in the address, so the phone's Back goes one step back.
