-- A class can run on days of the stay instead of dates. Empty on every existing class, which then runs as before.
ALTER TABLE "ProgramEvent" ADD COLUMN "from_day" INTEGER, ADD COLUMN "to_day" INTEGER;
