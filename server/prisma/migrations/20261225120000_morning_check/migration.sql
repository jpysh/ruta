-- The morning check (sprint 4 of #1453): off at every centre until its admin, or a starter pack, turns it on.
ALTER TABLE "Settings" ADD COLUMN "morning_check" BOOLEAN NOT NULL DEFAULT false;
-- Who does it, besides the doctors.
ALTER TABLE "Staff" ADD COLUMN "morning_check" BOOLEAN NOT NULL DEFAULT false;
-- What a morning check says about a guest has no treatment to name them by.
ALTER TABLE "LinkIssue" ADD COLUMN "patient_id" TEXT;
