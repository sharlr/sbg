-- Recurring expenses & income: a schedule, and one dated occurrence per period (so nothing is forgotten).
CREATE TABLE "recurring_entries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "kind" VARCHAR(10) NOT NULL CHECK ("kind" IN ('EXPENSE', 'INCOME')),
  "name" TEXT NOT NULL,
  "description" TEXT,
  "supplier_id" UUID REFERENCES "suppliers"("id") ON DELETE RESTRICT,
  "client_id" UUID REFERENCES "clients"("id") ON DELETE RESTRICT,
  "account_id" UUID NOT NULL REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT,
  "pay_account_id" UUID REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT,
  "amount" DECIMAL(18,4) CHECK ("amount" IS NULL OR "amount" > 0), -- NULL = varies (e.g. electricity bill)
  "currency_code" CHAR(3) NOT NULL DEFAULT 'DJF',
  "frequency" VARCHAR(20) NOT NULL DEFAULT 'MONTHLY' CHECK ("frequency" IN ('WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY')),
  "start_date" DATE NOT NULL,
  "end_date" DATE,
  "remind_days" INTEGER CHECK ("remind_days" BETWEEN 0 AND 60), -- NULL = 3 days
  "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "recurring_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recurring_entries_dates" CHECK ("end_date" IS NULL OR "end_date" >= "start_date")
);

CREATE TABLE "recurring_occurrences" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "entry_id" UUID NOT NULL REFERENCES "recurring_entries"("id") ON DELETE CASCADE,
  "due_date" DATE NOT NULL,
  "amount" DECIMAL(18,4),
  "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING', -- PENDING | RECORDED | SKIPPED
  "expense_id" UUID REFERENCES "expense_records"("id") ON DELETE RESTRICT,
  "journal_entry_id" UUID REFERENCES "journal_entries"("id") ON DELETE RESTRICT,
  "note" VARCHAR(300),
  "recorded_at" TIMESTAMPTZ(6),
  "recorded_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "recurring_occurrences_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "recurring_occurrences_entry_id_due_date_key" ON "recurring_occurrences"("entry_id", "due_date");
CREATE INDEX "recurring_occurrences_status_due_date_idx" ON "recurring_occurrences"("status", "due_date");

-- Tasks, meetings and reminders assigned to employees.
CREATE TABLE "tasks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "kind" VARCHAR(20) NOT NULL DEFAULT 'TASK' CHECK ("kind" IN ('TASK', 'MEETING', 'REMINDER')),
  "title" TEXT NOT NULL,
  "description" TEXT,
  "priority" VARCHAR(10) NOT NULL DEFAULT 'NORMAL' CHECK ("priority" IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
  "status" VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK ("status" IN ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
  "start_at" TIMESTAMPTZ(6),
  "end_at" TIMESTAMPTZ(6),
  "due_at" TIMESTAMPTZ(6),
  "location" VARCHAR(300),
  "client_id" UUID REFERENCES "clients"("id") ON DELETE SET NULL,
  "assignee_ids" UUID[] NOT NULL DEFAULT '{}',
  "remind_minutes" INTEGER CHECK ("remind_minutes" IS NULL OR "remind_minutes" BETWEEN 0 AND 43200),
  "repeat" VARCHAR(10) NOT NULL DEFAULT 'NONE' CHECK ("repeat" IN ('NONE', 'DAILY', 'WEEKLY', 'MONTHLY')),
  "completed_at" TIMESTAMPTZ(6),
  "completed_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "tasks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tasks_dates" CHECK ("end_at" IS NULL OR "start_at" IS NULL OR "end_at" >= "start_at")
);
CREATE INDEX "tasks_assignee_ids_idx" ON "tasks" USING GIN ("assignee_ids");
CREATE INDEX "tasks_status_idx" ON "tasks"("status");

-- Leave management: types, yearly entitlements, public holidays, working-day counts on requests.
CREATE TABLE "leave_types" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(30) NOT NULL,
  "name" TEXT NOT NULL,
  "annual_days" DECIMAL(6,2) NOT NULL DEFAULT 0 CHECK ("annual_days" >= 0 AND "annual_days" <= 366),
  "tracks_balance" BOOLEAN NOT NULL DEFAULT false,
  "paid" BOOLEAN NOT NULL DEFAULT true,
  "max_carry_over" DECIMAL(6,2) CHECK ("max_carry_over" IS NULL OR "max_carry_over" >= 0),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "leave_types_code_key" ON "leave_types"("code");

CREATE TABLE "leave_entitlements" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "employee_id" UUID NOT NULL REFERENCES "employees"("id") ON DELETE RESTRICT,
  "year" INTEGER NOT NULL CHECK ("year" BETWEEN 2000 AND 2100),
  "leave_type" VARCHAR(30) NOT NULL,
  "days" DECIMAL(6,2) NOT NULL CHECK ("days" >= 0 AND "days" <= 366),
  "carried_over" DECIMAL(6,2) NOT NULL DEFAULT 0 CHECK ("carried_over" >= 0),
  "note" VARCHAR(300),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  CONSTRAINT "leave_entitlements_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "leave_entitlements_employee_id_year_leave_type_key" ON "leave_entitlements"("employee_id", "year", "leave_type");

CREATE TABLE "public_holidays" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "holiday_date" DATE NOT NULL,
  "name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "public_holidays_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "public_holidays_holiday_date_idx" ON "public_holidays"("holiday_date");

ALTER TABLE "leave_requests"
  ADD COLUMN "days" DECIMAL(6,2),
  ADD COLUMN "half_day" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "decided_by" UUID,
  ADD COLUMN "decided_at" TIMESTAMPTZ(6),
  ADD COLUMN "decision_note" VARCHAR(300),
  ADD CONSTRAINT "leave_requests_dates" CHECK ("end_date" >= "start_date");

-- Weekly rest days (ISO weekday numbers, 1 = Monday … 7 = Sunday); leave counts working days only.
ALTER TABLE "company_profile" ADD COLUMN "weekend_days" SMALLINT[] NOT NULL DEFAULT '{5}';

-- Existing requests: count their working days (Friday rest day) so balances include them.
UPDATE "leave_requests" r SET "days" = (
  SELECT count(*) FROM generate_series(r."start_date", r."end_date", interval '1 day') d WHERE extract(isodow FROM d) <> 5
) WHERE "days" IS NULL AND "end_date" >= "start_date";