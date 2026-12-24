# Patients are read from photos on the centre's own server
24 Dec 2026, #1426. Replaces "no text recognition" in #510.

**Decision.** A photo is read by Tesseract (open source, Apache-2.0), installed in the app's own image. Nothing goes to
another company and the picture is not kept unless the admin keeps it as the passport photo.

**Why the server and not the phone.** The photo is already stored there when kept. The phone would download about 7 MB
and older phones are slow. On the server one photo took about half a second and 40 MB.

**What was tried.** Nine made-up passport pictures: small, blurred, far away, tilted, sideways, in shadow. In most upright pictures
the number was read; a tilt of 3 degrees or more, or sideways, failed, so the app turns the picture
and tries again. Shadow needed Tesseract's local threshold setting. A printed guest list was read with no mistakes.
Real passports have not been tried.

**Rules.**
- Number, date of birth and expiry are filled only when the passport's own check digits agree. One
  look-alike (O and 0, I and 1, B and 8, S and 5) may be put right.
- The page must also print the same number. The check digit cannot tell L from 1: L898902C3 once came out as 1898902C3.
- The expiry is kept with the patient, for Form C.
- The name has no check digit, so the admin is asked to check it, and the number, before saving.
- Nothing is saved from a photo without the admin's tap.
- Handwriting and Aadhaar are not read. For Aadhaar the app asks for the first eight digits to be covered.
- Excel is read in the browser. A PDF is read with poppler, already in the image.

**Not chosen.** A cloud reader (identity data leaves the centre). A local AI model (too heavy for a small server).
