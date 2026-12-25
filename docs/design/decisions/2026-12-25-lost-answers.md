# What a lost answer looks like
25 Dec 2026, decided by Claude after a failed release check and a simulated admin's review.

- **Offline line.** A read that left before the signal went, and landed after, cleared "Offline, showing as of". Calls are now numbered as they leave: only one that left after the last failure clears the line, and a late failure from before a newer answer does not raise it. While the line is up the app asks the server every 10 seconds and reads the screen again once it answers.
- **Day check.** When the check for problems failed, the day looked like one with nothing wrong. Now the last known problems of that day stay and the screen says "Problems could not be checked", with "Check again".
