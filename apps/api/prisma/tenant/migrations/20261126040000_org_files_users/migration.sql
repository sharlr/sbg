-- Users: optional email (username sign-in), designation, branch access.
ALTER TABLE "tenant_users"
  ALTER COLUMN "email" DROP NOT NULL,
  ADD COLUMN "designation" VARCHAR(120),
  ADD COLUMN "all_branches" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "branch_ids" UUID[] NOT NULL DEFAULT '{}';

-- Secondary print identity: own address and contacts.
ALTER TABLE "company_profile"
  ADD COLUMN "alt_address" TEXT,
  ADD COLUMN "alt_phone" VARCHAR(40),
  ADD COLUMN "alt_email" VARCHAR(320),
  ADD COLUMN "alt_website" VARCHAR(200);

CREATE TABLE "legal_entities" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(20) NOT NULL,
  "name" TEXT NOT NULL,
  "tax_id" VARCHAR(60),
  "address" TEXT,
  "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "legal_entities_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "legal_entities_code_key" ON "legal_entities"("code");

CREATE TABLE "payment_methods" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(20) NOT NULL,
  "name" TEXT NOT NULL,
  "account_id" UUID REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payment_methods_code_key" ON "payment_methods"("code");

ALTER TABLE "payments" ADD COLUMN "method_id" UUID REFERENCES "payment_methods"("id") ON DELETE RESTRICT;

CREATE TABLE "attachments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "entity_type" VARCHAR(40) NOT NULL,
  "entity_id" UUID NOT NULL,
  "file_name" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(100) NOT NULL,
  "size_bytes" INTEGER NOT NULL CHECK ("size_bytes" > 0 AND "size_bytes" <= 10485760),
  "sha256" VARCHAR(64) NOT NULL,
  "data" BYTEA NOT NULL,
  "note" VARCHAR(300),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  CONSTRAINT "attachments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "attachments_entity_type_entity_id_idx" ON "attachments"("entity_type", "entity_id");

-- Chart of accounts tree.
ALTER TABLE "chart_of_accounts"
  ADD COLUMN "parent_id" UUID REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT,
  ADD COLUMN "is_group" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "chart_of_accounts_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
CREATE INDEX "chart_of_accounts_parent_id_idx" ON "chart_of_accounts"("parent_id");

-- Group accounts only total their children: refuse direct postings at the database level too.
CREATE FUNCTION journal_lines_no_group() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM chart_of_accounts WHERE id = NEW.account_id AND is_group) THEN
    RAISE EXCEPTION 'cannot post to a group account';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_lines_no_group BEFORE INSERT ON "journal_entry_lines"
  FOR EACH ROW EXECUTE FUNCTION journal_lines_no_group();