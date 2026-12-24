# The prescription is kept with the stay, for admins only
24 Dec 2026, #1428, decided by Claude. The photo is the proof behind a booked plan.

**What.** From the guest's card, Prescription takes a photo or a file (image or PDF). It can be opened and removed, with Undo.
Up to 20 pages a stay.

**Where it is stored.** In the centre's own database, table `PrescriptionPage`, one row a page. No folder of files: backup,
restore, export and import then carry it with nothing new to set up.

**What is kept.** Always a JPEG of about 1600 px on the long side. The phone shrinks a photo; the server refuses anything that
is not a JPEG or PDF, a photo over 3 MB, a file over 8 MB, or a PDF over 5 pages. The place, time and phone model are
removed twice: on the phone, and again on the server. A PDF is redrawn as pictures of its pages, so nothing hidden or active
in the file is kept, and any phone can show it.

**Who sees it.** Admins. A therapist's account is refused and is not told one exists; the guest's link, every staff link and the
public API never mention it. All tested. The doctor's link does not show it yet: the doctor wrote the paper, and the plan
booked from it is already on their round.

**Backup size.** Counted at 0.3 MB for a camera photo of paper (made-up clean pages came to 0.04), which does not compress further. Twenty new guests a month with two pages each
add about 12 MB a month to every backup. The backup service keeps 48 hourly copies, each whole, so a year of this
(about 150 MB) takes about 7 GB of disk. Fine for the first months; before a year, keep fewer hourly copies.

**When a patient is removed.** Someone with nothing on record is deleted, and the pages go with them. Someone with a given
treatment is archived, and the pages stay with the record. Copies in backups go as those backups are replaced, after two days
on the server. "Did not arrive" deletes the stay but not the pages, so its Undo brings them back.

**Not chosen.** Files in a folder (a second thing to back up); keeping the original PDF; adding from the doctor's link.
