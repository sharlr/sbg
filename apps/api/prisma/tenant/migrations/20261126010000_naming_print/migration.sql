-- Naming series patterns ({YYYY} {YY} {MM} {DD} and {###…} for the counter) with optional periodic reset.
ALTER TABLE "numbering_series"
  ADD COLUMN "pattern" VARCHAR(60) NOT NULL DEFAULT '{#####}',
  ADD COLUMN "reset_period" VARCHAR(10) NOT NULL DEFAULT 'NEVER',
  ADD COLUMN "current_period" VARCHAR(7),
  ADD CONSTRAINT "numbering_series_reset_check" CHECK ("reset_period" IN ('NEVER','YEARLY','MONTHLY'));
-- Keep existing numbering exactly as it was: prefix + 5-digit counter.
UPDATE "numbering_series" SET "pattern" = replace(replace("prefix", '{', ''), '}', '') || '{#####}';

-- Secondary print identity for quotations / invoices.
ALTER TABLE "company_profile"
  ADD COLUMN "alt_company_name" TEXT,
  ADD COLUMN "alt_logo_data" TEXT;
