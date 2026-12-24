-- Every centre keeps the words it sees today.
ALTER TABLE "Settings" ADD COLUMN "word_patient" TEXT NOT NULL DEFAULT 'Patient',
ADD COLUMN "word_therapist" TEXT NOT NULL DEFAULT 'Therapist',
ADD COLUMN "word_leaving" TEXT NOT NULL DEFAULT 'Discharge';
