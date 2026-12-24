-- #1428: the photo of a prescription, kept with the stay. A page a row, always a JPEG.
CREATE TABLE "PrescriptionPage" (
    "id" TEXT NOT NULL,
    "patient_id" TEXT NOT NULL,
    "stay_id" TEXT NOT NULL,
    "image" BYTEA NOT NULL,
    "added_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrescriptionPage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PrescriptionPage_patient_id_idx" ON "PrescriptionPage"("patient_id");

ALTER TABLE "PrescriptionPage" ADD CONSTRAINT "PrescriptionPage_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
