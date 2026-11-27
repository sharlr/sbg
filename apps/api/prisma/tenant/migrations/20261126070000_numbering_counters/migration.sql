-- One counter per series and period, so a document dated in an earlier year/month continues that period's
-- numbering instead of restarting it (which produced duplicate numbers when back-dating across a reset).
CREATE TABLE "numbering_counters" (
  "code" VARCHAR(20) NOT NULL,
  "period" VARCHAR(7) NOT NULL,
  "next_number" INTEGER NOT NULL CHECK ("next_number" >= 1),
  CONSTRAINT "numbering_counters_pkey" PRIMARY KEY ("code", "period")
);
INSERT INTO "numbering_counters" ("code", "period", "next_number")
  SELECT "code", "current_period", "next_number" FROM "numbering_series"
  WHERE "reset_period" <> 'NEVER' AND "current_period" IS NOT NULL;
