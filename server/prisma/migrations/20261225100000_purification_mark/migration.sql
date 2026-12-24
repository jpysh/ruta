-- #1453: "once a stay" and "a purification" were one idea. Each row keeps what it meant:
-- every once-only treatment so far was treated as the stay's purification.
ALTER TABLE "Therapy" ADD COLUMN "is_purification" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Therapy" SET "is_purification" = true WHERE "once_per_course" AND NOT "before_purification";

-- The everyday diet and a purification's diets were found by their English names.
ALTER TABLE "DietTemplate" ADD COLUMN "purpose" TEXT;
UPDATE "DietTemplate" SET "purpose" = CASE
  WHEN "name" = 'General sattvic plan' THEN 'everyday'
  WHEN "name" LIKE 'Before purification%' THEN 'before_purification'
  WHEN "name" LIKE 'Internal oleation%' THEN 'oleation'
  WHEN "name" LIKE 'After purification%' THEN 'after_purification'
END;
