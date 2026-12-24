-- #1453: two plain facts the reminders and setup follow. Every centre so far is yes to both.
ALTER TABLE "Settings" ADD COLUMN "own_treatments" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Settings" ADD COLUMN "doctor_sees_guests" BOOLEAN NOT NULL DEFAULT true;
