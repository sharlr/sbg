-- Username sign-in (email becomes optional), per-user theme, session activity, tenant backups.
ALTER TABLE "users"
  ALTER COLUMN "email" DROP NOT NULL,
  ALTER COLUMN "email_normalized" DROP NOT NULL,
  ADD COLUMN "username" VARCHAR(60),
  ADD COLUMN "theme" VARCHAR(10),
  ADD CONSTRAINT "users_identifier_check" CHECK ("email_normalized" IS NOT NULL OR "username" IS NOT NULL),
  ADD CONSTRAINT "users_username_check" CHECK ("username" IS NULL OR "username" ~ '^[a-z0-9][a-z0-9._-]{2,59}$');
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

ALTER TABLE "user_sessions"
  ADD COLUMN "last_tenant" VARCHAR(63),
  ADD COLUMN "last_module" VARCHAR(60);

CREATE TABLE "tenant_backups" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL REFERENCES "tenants"("id") ON DELETE RESTRICT,
  "version" INTEGER NOT NULL,
  "file_name" VARCHAR(200) NOT NULL,
  "size_bytes" BIGINT NOT NULL,
  "sha256" VARCHAR(64) NOT NULL,
  "kind" VARCHAR(20) NOT NULL CHECK ("kind" IN ('AUTO','MANUAL','PRE_RESTORE')),
  "status" VARCHAR(20) NOT NULL DEFAULT 'READY',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "created_by" UUID,
  "expires_at" TIMESTAMPTZ(6),
  CONSTRAINT "tenant_backups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "tenant_backups_tenant_id_version_key" ON "tenant_backups"("tenant_id", "version");
CREATE INDEX "tenant_backups_tenant_id_sha256_idx" ON "tenant_backups"("tenant_id", "sha256");

CREATE TABLE "tenant_backup_schedules" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL REFERENCES "tenants"("id") ON DELETE RESTRICT,
  "time_of_day" VARCHAR(5) NOT NULL CHECK ("time_of_day" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  "retention_days" INTEGER NOT NULL CHECK ("retention_days" BETWEEN 1 AND 3650),
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "next_run_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "tenant_backup_schedules_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "tenant_backup_schedules_enabled_next_run_at_idx" ON "tenant_backup_schedules"("enabled", "next_run_at");
