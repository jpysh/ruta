-- #1453: every centre so far is Ayurveda, and stays it.
ALTER TABLE "Settings" ADD COLUMN "centre_kind" TEXT NOT NULL DEFAULT 'ayurveda';
