CREATE TABLE "tenants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "slug" VARCHAR(63) NOT NULL,
  "status" VARCHAR(20) NOT NULL,
  "default_locale" VARCHAR(10) NOT NULL DEFAULT 'fr',
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'Africa/Djibouti',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "activated_at" TIMESTAMPTZ(6),
  CONSTRAINT "tenants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tenants_status_check" CHECK ("status" IN ('PROVISIONING','ACTIVE','SUSPENDED','FAILED','DELETED')),
  CONSTRAINT "tenants_slug_check" CHECK ("slug" ~ '^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$')
);
CREATE UNIQUE INDEX "tenants_slug_key" ON "tenants"("slug");
CREATE INDEX "tenants_status_idx" ON "tenants"("status");

CREATE TABLE "tenant_databases" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "host" TEXT NOT NULL,
  "port" INTEGER NOT NULL DEFAULT 5432,
  "database_name" VARCHAR(63) NOT NULL,
  "username" VARCHAR(63) NOT NULL,
  "secret_ref" TEXT NOT NULL,
  "ssl_mode" VARCHAR(20) NOT NULL DEFAULT 'disable',
  "status" VARCHAR(20) NOT NULL DEFAULT 'CREATING',
  "schema_version" VARCHAR(100),
  "config_version" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "tenant_databases_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tenant_databases_status_check" CHECK ("status" IN ('CREATING','READY','FAILED'))
);
CREATE UNIQUE INDEX "tenant_databases_tenant_id_key" ON "tenant_databases"("tenant_id");
CREATE UNIQUE INDEX "tenant_databases_database_name_key" ON "tenant_databases"("database_name");

CREATE TABLE "users" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "email" VARCHAR(320) NOT NULL,
  "email_normalized" VARCHAR(320) NOT NULL,
  "password_hash" TEXT NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'INVITED',
  "email_verified_at" TIMESTAMPTZ(6),
  "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
  "failed_login_count" INTEGER NOT NULL DEFAULT 0,
  "locked_until" TIMESTAMPTZ(6),
  "preferred_locale" VARCHAR(10),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_login_at" TIMESTAMPTZ(6),
  CONSTRAINT "users_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "users_status_check" CHECK ("status" IN ('INVITED','ACTIVE','LOCKED','DISABLED')),
  CONSTRAINT "users_email_normalized_check" CHECK ("email_normalized" = lower(btrim("email_normalized")))
);
CREATE UNIQUE INDEX "users_email_normalized_key" ON "users"("email_normalized");

CREATE TABLE "user_sessions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "session_hash" VARCHAR(64) NOT NULL,
  "ip" VARCHAR(64),
  "user_agent" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "user_sessions_session_hash_key" ON "user_sessions"("session_hash");
CREATE INDEX "user_sessions_user_id_idx" ON "user_sessions"("user_id");

CREATE TABLE "login_history" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID,
  "email_attempted" VARCHAR(320) NOT NULL,
  "success" BOOLEAN NOT NULL,
  "reason" VARCHAR(40),
  "ip" VARCHAR(64),
  "user_agent" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "login_history_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "login_history_created_at_idx" ON "login_history"("created_at");

CREATE TABLE "user_memberships" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  "invited_by" UUID,
  "joined_at" TIMESTAMPTZ(6),
  CONSTRAINT "user_memberships_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_memberships_status_check" CHECK ("status" IN ('PENDING','ACTIVE','REVOKED'))
);
CREATE UNIQUE INDEX "user_memberships_user_id_tenant_id_key" ON "user_memberships"("user_id", "tenant_id");
CREATE INDEX "user_memberships_tenant_id_status_idx" ON "user_memberships"("tenant_id", "status");

CREATE TABLE "tenant_invitations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "email" VARCHAR(320) NOT NULL,
  "token_hash" VARCHAR(64) NOT NULL,
  "invited_by" UUID,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "accepted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "tenant_invitations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "tenant_invitations_token_hash_key" ON "tenant_invitations"("token_hash");
CREATE INDEX "tenant_invitations_expires_at_idx" ON "tenant_invitations"("expires_at");

CREATE TABLE "platform_roles" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(60) NOT NULL,
  "name" TEXT NOT NULL,
  CONSTRAINT "platform_roles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "platform_roles_code_key" ON "platform_roles"("code");

CREATE TABLE "platform_user_roles" (
  "user_id" UUID NOT NULL,
  "role_id" UUID NOT NULL,
  CONSTRAINT "platform_user_roles_pkey" PRIMARY KEY ("user_id", "role_id")
);

CREATE TABLE "platform_audit_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "actor_user_id" UUID,
  "action" VARCHAR(120) NOT NULL,
  "target_type" VARCHAR(60),
  "target_id" VARCHAR(64),
  "metadata_json" JSONB,
  "ip_address" VARCHAR(64),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_audit_logs_created_at_idx" ON "platform_audit_logs"("created_at");

CREATE TABLE "tenant_provisioning_jobs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "status" VARCHAR(20) NOT NULL,
  "step" VARCHAR(40) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "error_code" VARCHAR(60),
  "input_json" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "tenant_provisioning_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tenant_provisioning_jobs_status_check" CHECK ("status" IN ('RUNNING','SUCCEEDED','FAILED'))
);
CREATE INDEX "tenant_provisioning_jobs_tenant_id_idx" ON "tenant_provisioning_jobs"("tenant_id");

ALTER TABLE "tenant_databases" ADD CONSTRAINT "tenant_databases_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "user_memberships" ADD CONSTRAINT "user_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "user_memberships" ADD CONSTRAINT "user_memberships_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_invitations" ADD CONSTRAINT "tenant_invitations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "platform_user_roles" ADD CONSTRAINT "platform_user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "platform_user_roles" ADD CONSTRAINT "platform_user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "platform_roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_provisioning_jobs" ADD CONSTRAINT "tenant_provisioning_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
