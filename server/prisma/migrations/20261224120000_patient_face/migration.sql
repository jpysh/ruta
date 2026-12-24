-- The patient's own face, kept apart from the patient so no list loads it (#1429).
CREATE TABLE "PatientFace" (
    "patient_id" TEXT NOT NULL,
    "image" BYTEA NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PatientFace_pkey" PRIMARY KEY ("patient_id")
);

ALTER TABLE "PatientFace" ADD CONSTRAINT "PatientFace_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
