-- Recurring invoice profiles: a template invoice repeated on a schedule.
CREATE TABLE "recurring_invoices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "client_id" UUID NOT NULL REFERENCES "clients"("id") ON DELETE RESTRICT,
  "name" TEXT NOT NULL,
  "reference" VARCHAR(100),
  "frequency" VARCHAR(20) NOT NULL CHECK ("frequency" IN ('WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY')),
  "start_date" DATE NOT NULL,
  "end_date" DATE,
  "payment_terms_days" INTEGER NOT NULL DEFAULT 0 CHECK ("payment_terms_days" BETWEEN 0 AND 365),
  "subject" VARCHAR(300),
  "notes" TEXT,
  "terms" TEXT,
  "invoice_type" VARCHAR(30) NOT NULL DEFAULT 'OTHER_SERVICE',
  "currency_code" CHAR(3) NOT NULL,
  "discount_type" VARCHAR(10),
  "discount_value" DECIMAL(18,4),
  "lines" JSONB NOT NULL,
  "create_as" VARCHAR(20) NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK ("create_as" IN ('DRAFT', 'PENDING_APPROVAL')),
  "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK ("status" IN ('ACTIVE', 'STOPPED')),
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "recurring_invoices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recurring_invoices_dates" CHECK ("end_date" IS NULL OR "end_date" >= "start_date")
);

ALTER TABLE "documents"
  ADD COLUMN "subject" VARCHAR(300),
  ADD COLUMN "recurring_id" UUID REFERENCES "recurring_invoices"("id") ON DELETE RESTRICT,
  ADD COLUMN "recurring_date" DATE;
-- One invoice per profile and period, ever (a cancelled one is not recreated automatically).
CREATE UNIQUE INDEX "documents_recurring_period_key" ON "documents"("recurring_id", "recurring_date") WHERE "recurring_id" IS NOT NULL;
