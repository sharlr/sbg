ALTER TABLE "company_profile"
  ADD COLUMN "payroll_days_per_month" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN "late_rate_per_minute" DECIMAL(18,4) NOT NULL DEFAULT 8,
  ADD COLUMN "late_rounding" DECIMAL(18,4) NOT NULL DEFAULT 500;

ALTER TABLE "employees"
  ADD COLUMN "declaration" VARCHAR(20) NOT NULL DEFAULT 'DECLARED',
  ADD COLUMN "seniority_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "cnss_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "employees_declaration" CHECK ("declaration" IN ('DECLARED', 'UNDECLARED', 'FIXED'));

-- Runs can now cover one branch or all branches; several per month.
DROP INDEX "payroll_periods_period_key";
ALTER TABLE "payroll_periods" ADD COLUMN "reference" VARCHAR(40), ADD COLUMN "branch_id" UUID;
UPDATE "payroll_periods" SET "reference" = 'PAY-' || "period" || '-ALL';
ALTER TABLE "payroll_periods" ALTER COLUMN "reference" SET NOT NULL;
CREATE UNIQUE INDEX "payroll_periods_reference_key" ON "payroll_periods"("reference");
CREATE INDEX "payroll_periods_period_idx" ON "payroll_periods"("period");
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payslips"
  ADD COLUMN "branch_id" UUID,
  ADD COLUMN "declaration" VARCHAR(20) NOT NULL DEFAULT 'DECLARED',
  ADD COLUMN "seniority" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "absent_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
  ADD COLUMN "absence_deduction" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "cnss" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "its" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "late_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "late_deduction" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "advance" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "other_deduction" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "bonus" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "net_bonus" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "total_cost" DECIMAL(18,4) NOT NULL DEFAULT 0;
UPDATE "payslips" SET "net_bonus" = "net", "total_cost" = "gross";
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "payroll_inputs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "employee_id" UUID NOT NULL,
  "period" VARCHAR(7) NOT NULL,
  "absent_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
  "late_minutes" INTEGER NOT NULL DEFAULT 0,
  "advance" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "bonus" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "other_deduction" DECIMAL(18,4) NOT NULL DEFAULT 0,
  "notes" VARCHAR(300),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  CONSTRAINT "payroll_inputs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payroll_inputs_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payroll_inputs_non_negative" CHECK ("absent_days" >= 0 AND "late_minutes" >= 0 AND "advance" >= 0 AND "bonus" >= 0 AND "other_deduction" >= 0)
);
CREATE UNIQUE INDEX "payroll_inputs_employee_id_period_key" ON "payroll_inputs"("employee_id", "period");
CREATE INDEX "payroll_inputs_period_idx" ON "payroll_inputs"("period");

CREATE TABLE "its_brackets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "lower_bound" DECIMAL(18,4) NOT NULL,
  "upper_bound" DECIMAL(18,4) NOT NULL,
  "tax_amount" DECIMAL(18,4) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "its_brackets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "its_brackets_bounds" CHECK ("lower_bound" >= 0 AND "upper_bound" >= "lower_bound" AND "tax_amount" >= 0)
);

CREATE TABLE "salary_advances" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "employee_id" UUID NOT NULL,
  "advance_date" DATE NOT NULL,
  "amount" DECIMAL(18,4) NOT NULL,
  "account_id" UUID NOT NULL,
  "notes" VARCHAR(300),
  "status" VARCHAR(20) NOT NULL DEFAULT 'POSTED',
  "journal_entry_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  CONSTRAINT "salary_advances_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "salary_advances_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "salary_advances_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "salary_advances_amount" CHECK ("amount" > 0)
);
CREATE INDEX "salary_advances_advance_date_idx" ON "salary_advances"("advance_date");