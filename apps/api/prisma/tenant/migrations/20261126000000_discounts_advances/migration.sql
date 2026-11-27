-- Discounts on quotations / invoices / supplier bills, and traceable advance applications.
ALTER TABLE "documents"
  ADD COLUMN "discount_type" VARCHAR(10),
  ADD COLUMN "discount_value" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "discount_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "documents_discount_type_check" CHECK ("discount_type" IS NULL OR "discount_type" IN ('PERCENT','AMOUNT')),
  ADD CONSTRAINT "documents_discount_check" CHECK ("discount_amount" >= 0 AND "discount_value" >= 0);

ALTER TABLE "document_lines"
  ADD COLUMN "discount_pct" DECIMAL(9,4) NOT NULL DEFAULT 0,
  ADD COLUMN "net_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "document_lines_discount_pct_check" CHECK ("discount_pct" >= 0 AND "discount_pct" <= 100);
-- Existing lines had no discounts: the taxed/posted amount equals the line total.
UPDATE "document_lines" SET "net_amount" = "line_total";

ALTER TABLE "payment_allocations"
  ADD COLUMN "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  ADD COLUMN "created_by" UUID;
