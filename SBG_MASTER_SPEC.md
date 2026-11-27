# SUPER BUSINESS GESTION (SBG) — MASTER BUILD SPECIFICATION

> **Single source of truth for building the complete application with Claude Code.**
> Consolidates: (1) NEXUS RAJAN Business Management ERP Technical Specification v1.0, (2) SBG Project Foundation v1.0 (multi-tenant architecture), (3) Manual Nginx Integration Guide for the existing production VPS.
> Version 1.0 — 2026-11-25

---

## 0. INSTRUCTIONS FOR CLAUDE CODE (read first, follow always)

1. **Build in phases** (Section 17). Do not start a phase until the previous phase's exit criteria and tests pass. At the end of each phase: run all tests, summarise what was built, list deviations from this spec, and stop for user review.
2. **This spec wins** over the illustrative SQL/Prisma excerpts. Excerpts are starter patterns: complete every field, relation, index, enum and referential action.
3. **Never touch other applications on the VPS.** The VPS already runs cms, tracker, ERPNext (frappe_docker), shop1 (WordPress), super-gestion. Do not stop, restart, rename, reconfigure, or reuse their containers, networks, volumes, databases or Nginx site files. The SBG compose project name is `sbg`; it must not collide with `super-gestion`.
4. **Never run commands against production** (the VPS) yourself. Produce scripts and step lists; the user runs them. Development and tests run locally in Docker.
5. **No customer branding in code.** NEXUS RAJAN is the *first tenant*, not the product. Company name, logo, currencies, chart of accounts etc. are tenant data/seed configuration.
6. **Security is not optional**: backend-enforced permissions, tenant isolation, no secrets in logs/responses/bundles. Every permission rule gets a negative test.
7. **Money**: `NUMERIC`/`Decimal` only. Never floats. Posted financial records are immutable; corrections are reversals.
8. Write tests alongside code (unit + integration against real PostgreSQL in Docker). Do not declare a feature complete because a screen exists.
9. Keep migrations small and reviewable — one domain per migration. Commit generated migration files. Pin dependency versions (lockfile committed).
10. Use current stable versions of the stack at build time. If the current Prisma major uses `prisma.config.ts` / driver adapters instead of `url` in the schema, follow the current Prisma conventions — the schema excerpts below are illustrative.

---

## 1. PRODUCT SUMMARY

**Super Business Gestion (SBG)** is a multi-tenant SaaS business management ERP for IT-service / technical-support / equipment-sales / installation businesses. Each subscribing business is a **tenant** with its own PostgreSQL database. The first production tenant is **NEXUS RAJAN** (Djibouti; base currency DJF).

The platform covers: customers & suppliers, employees, GPS attendance & geofencing, client visits & field service, technical tasks/projects, purchasing & inventory, material delivery vs. consumption, quotations & sales, monthly IT support contracts, installation/maintenance billing, invoicing & collections, supplier invoices & payments, multiple bank/cash accounts, expenses, full double-entry accounting, P&L and financial statements, employee performance reporting, basic payslips, management dashboards, RBAC and audit trails.

**Core design principle — traceability:** every operational transaction must be traceable. Opening a client must show exactly what the company purchased, delivered, installed, maintained, invoiced, received and earned for that client.

### 1.1 Consolidated decisions (conflicts between source documents resolved)

| Topic | Decision |
|---|---|
| Tenancy | Shared application + central platform DB (`sbg_platform`) + **one PostgreSQL database per tenant** |
| Tenant URL | Path-based: `https://sbg.nexusrajan.com/{tenant-slug}/...` |
| Production host | `sbg.nexusrajan.com` (single host). The ERP spec's `app.` / `api.` / `files.` subdomains are **replaced** by paths: `/{slug}/...` (web), `/api/v1/...` (API), files via authenticated API endpoints / short-lived signed URLs |
| Business data isolation | Database selection is the tenant boundary. No `tenant_id` on tenant business tables |
| Company reference on records | Tenant DB contains `company_profile` + `branches`; records carry `branch_id` where relevant (multi-company inside a tenant is a future module) |
| Identity | Global users in platform DB; access via tenant membership; roles are tenant-local |
| Languages | French and English (UI, documents, number/date/currency formatting) |
| Currencies | DJF (default base, configurable per tenant), USD, EUR, + configurable |
| Interfaces | One Next.js app with: Platform admin, Management portal, Finance portal, Employee mobile PWA |
| Accounting | Full double-entry, perpetual inventory, moving weighted-average cost (FIFO later), immutable posted journals |
| Deletion | Soft delete for master records; reversal/cancellation for posted transactions |
| Reverse proxy | Existing **host** Nginx (systemd) terminates TLS and proxies to SBG's internal Nginx bound to `127.0.0.1:18080` |
| Database | Dedicated `sbg-postgres` container (PostgreSQL 16), not published to the host, not shared with other apps |
| Object storage | Dedicated private MinIO container (S3-compatible), never exposed publicly |
| Secrets for tenant DB credentials | Encrypted envelope (AES-256-GCM with `ENCRYPTION_KEY`) stored in `tenant_databases.secret_ref`; abstraction `SecretStore` so a real secret manager can replace it later |

---

## 2. ARCHITECTURE

### 2.1 Technology stack

| Component | Technology |
|---|---|
| Monorepo | pnpm workspaces (+ Turborepo optional) |
| Frontend | Next.js (App Router) + React + TypeScript |
| UI | Tailwind CSS + shadcn/ui; blue/white/grey corporate palette; light & dark themes |
| Backend | NestJS + TypeScript, REST, versioned `/api/v1` |
| Database | PostgreSQL 16 |
| ORM | Prisma — **two separate schemas and generated clients** (platform, tenant) |
| Auth | Server-side sessions in HttpOnly Secure cookies; Argon2id password hashing; optional TOTP MFA |
| Cache / jobs | Redis 7 + BullMQ |
| File storage | MinIO (S3-compatible), private bucket per tenant prefix |
| PDF | HTML templates + headless Chromium (Playwright/Puppeteer) in worker |
| Email | SMTP |
| PWA | Service worker + Web App Manifest; offline drafts in IndexedDB |
| Maps | OpenStreetMap (Leaflet); configurable geocoding provider |
| i18n | next-intl (or equivalent) on web; translated document templates |
| Deployment | Docker Compose behind host Nginx |
| Monitoring | Structured JSON logs, health endpoints, metrics |

### 2.2 Request flow

```
Browser ──https://sbg.nexusrajan.com/{slug}/...──▶ Host Nginx (TLS, :443)
   └─▶ 127.0.0.1:18080 sbg-nginx (internal)
         ├─ /api/*  ─▶ api (NestJS)
         │     ├─ authenticate global user (session cookie)
         │     ├─ resolve slug in sbg_platform.tenants (must be ACTIVE)
         │     ├─ verify ACTIVE user_membership
         │     ├─ load tenant DB secret (decrypt server-side)
         │     ├─ get pooled tenant Prisma client (connection manager)
         │     └─ permission check ─▶ tenant operation ─▶ audit log
         └─ /*      ─▶ web (Next.js)
api/worker ─▶ redis, sbg-postgres (sbg_platform + sbg_tenant_*), minio, SMTP
```

### 2.3 Interfaces (all in one Next.js app, separate route groups, guards and navigation)

- **Platform admin** `/platform/*` — tenant lifecycle, plans, users/memberships, provisioning jobs, platform audit, system health.
- **Management portal** `/{slug}/*` — business overview, clients/suppliers, employee monitoring, operational & financial reports, approvals, administration.
- **Finance portal** `/{slug}/finance/*` — quotations & invoices, customer/supplier payments, bank & cash, expenses, accounting, statements.
- **Employee PWA** `/{slug}/m/*` — attendance with GPS, assigned tasks, client visits, work reports, material delivery/consumption, photos & client signatures, own attendance history. Installable, mobile-first, offline drafts.

### 2.4 Repository layout

```
super-business-gestion/
  apps/
    web/                 # Next.js: platform admin, management, finance, employee PWA
    api/                 # NestJS REST API
    worker/              # BullMQ workers: provisioning, PDFs, emails, recurring invoices, backups triggers
  packages/
    platform-db/         # generated platform Prisma client + helpers
    tenant-db/           # generated tenant Prisma client + helpers
    database-manager/    # TenantDatabaseManager
    tenant-context/      # TenantContext types/helpers
    permissions/         # permission catalogue, role defaults, guards helpers
    validation/          # zod/class-validator schemas shared web/api
    shared-types/
    localization/        # fr/en message catalogues, formatting helpers
    accounting/          # posting engine (pure, heavily unit-tested)
  database/
    platform/prisma/schema.prisma + migrations/
    tenant/prisma/schema.prisma + migrations/
    seeds/               # permission catalogue, system roles, currencies, default chart of accounts (fr/en)
  infrastructure/
    docker/              # Dockerfiles, postgres init scripts
    nginx/               # internal sbg-nginx config
    host-nginx/          # host site file template for sbg.nexusrajan.com (Section 15)
    scripts/             # provisioning CLI, migrate-all-tenants, backup, restore
    backups/
    monitoring/
  documentation/         # API docs, install guide, admin manual, employee manual, testing docs, deployment guide
  docker-compose.yml           # production
  docker-compose.dev.yml       # local development overrides
  .env.example
  README.md
```

---

## 3. PLATFORM DATABASE (`sbg_platform`) — control plane

Stores only platform-level data. **Never** tenant invoices, employees, bank accounts or other business transactions.

| Table | Key fields |
|---|---|
| tenants | id UUID PK; name; slug UNIQUE varchar(63); status (PROVISIONING, ACTIVE, SUSPENDED, FAILED, DELETED); default_locale; timezone; created_at; activated_at |
| tenant_databases | id; tenant_id UNIQUE FK; provider; host; port; database_name UNIQUE; username; secret_ref (encrypted envelope); ssl_mode; status; schema_version; config_version |
| users | id UUID PK; email; email_normalized UNIQUE; password_hash; status (INVITED, ACTIVE, LOCKED, DISABLED); email_verified_at; mfa_enabled; mfa_secret_enc; failed_login_count; locked_until; preferred_locale; created_at; last_login_at |
| user_sessions | id; user_id; session_hash; ip; user_agent; created_at; last_seen_at; expires_at; revoked_at |
| login_history | id; user_id nullable; email_attempted; success; ip; user_agent; reason; created_at |
| user_memberships | id; user_id FK; tenant_id FK; status (PENDING, ACTIVE, REVOKED); invited_by; joined_at; UNIQUE(user_id, tenant_id) |
| tenant_invitations | id; tenant_id; email; token_hash; invited_by; expires_at; accepted_at |
| password_reset_tokens | id; user_id; token_hash; expires_at; used_at |
| tenant_plans | id; code UNIQUE; name; status; limits_json; modules_json |
| tenant_subscriptions | id; tenant_id; plan_id; status; starts_at; ends_at; billing_reference |
| tenant_usage | id; tenant_id; metric; period_start; period_end; quantity |
| platform_roles / platform_user_roles | code UNIQUE; UNIQUE(user_id, role_id) |
| platform_audit_logs | id; actor_user_id; action; target_type; target_id; metadata_json; ip_address; created_at |
| platform_settings | key PK; value_json; updated_at |
| tenant_migrations_log | id; tenant_id; migration_name; checksum; applied_at; status |
| tenant_provisioning_jobs | id; tenant_id; status; step; attempts; error_code; created_at; updated_at |
| support_access_grants | id; tenant_id; platform_user_id; granted_by; reason_code; scope; expires_at; revoked_at |

Constraints: UUID PKs, `timestamptz` for all times, normalized-email uniqueness in the DB, lowercase URL-safe slug matching `^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$`, explicit `ON DELETE` (prefer RESTRICT + soft deactivation), transactions for membership/invitation/status changes, indexes on tenant status, membership (user_id, tenant_id, status), invitation expiry, audit timestamps. Retention policies for audit and usage data.

**Reserved slugs** (rejected): `platform, admin, api, login, logout, auth, assets, static, _next, health, healthz, metrics, m, files, public, favicon.ico, robots.txt, manifest.webmanifest, sw.js, www, app, docs, support, status`.

Baseline SQL (complete in the Prisma migration):

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug varchar(63) NOT NULL UNIQUE,
  status varchar(20) NOT NULL CHECK (status IN ('PROVISIONING','ACTIVE','SUSPENDED','FAILED','DELETED')),
  default_locale varchar(10) NOT NULL DEFAULT 'fr',
  timezone varchar(64) NOT NULL DEFAULT 'Africa/Djibouti',
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz
);
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(320) NOT NULL,
  email_normalized varchar(320) NOT NULL UNIQUE,
  password_hash text NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'INVITED' CHECK (status IN ('INVITED','ACTIVE','LOCKED','DISABLED')),
  email_verified_at timestamptz,
  mfa_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
CREATE TABLE user_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  status varchar(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACTIVE','REVOKED')),
  joined_at timestamptz,
  UNIQUE (user_id, tenant_id)
);
CREATE TABLE tenant_databases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id),
  host text NOT NULL,
  port integer NOT NULL DEFAULT 5432,
  database_name varchar(63) NOT NULL UNIQUE,
  username varchar(63) NOT NULL,
  secret_ref text NOT NULL,
  ssl_mode varchar(20) NOT NULL DEFAULT 'disable', -- internal docker network; 'require' when DB moves off-host
  status varchar(20) NOT NULL DEFAULT 'CREATING',
  schema_version varchar(40)
);
```

---

## 4. TENANT DATABASE (`sbg_tenant_<id>`) — data plane

### 4.1 Common rules for every tenant business table

Every business record has: `id uuid`, `created_at`, `created_by` (global user id), `updated_at`, `updated_by`, `status` (record status), `deleted_at` (soft delete for master data), and `branch_id` where the record is branch-scoped.

- `NUMERIC(18,4)` for money, `NUMERIC(18,3)` for quantities, `NUMERIC(18,8)` for exchange rates. No floats for money.
- Every financial transaction stores: transaction currency, transaction amount, base currency, exchange rate, exchange-rate date, base-currency amount.
- Posted/approved financial and operational transactions are **never physically deleted or silently edited**. Corrections = cancellation, reversal, or adjustment documents. Enforce in services **and** with DB triggers that block UPDATE/DELETE on posted journal lines.
- Explicit document status + approval timestamp/actor on quotations, invoices, expenses, stock documents, service reports.
- Document numbers come from `numbering_series` (separate sequence per document type, gap-safe via row lock).
- Original attendance punch events are immutable; corrections are approved adjustment records.
- **Delivered ≠ consumed**: material delivered to a client and material consumed/installed are different transaction types (deliver 5 switches, install 3 → system shows 5 delivered, 3 installed, 2 remaining with client).

### 4.2 Tables by domain

| Domain | Tables |
|---|---|
| Company & config | company_profile, company_settings, branches, currencies, exchange_rates, languages, tax_categories, fiscal_years, accounting_periods, numbering_series, document_settings (templates & defaults) |
| Users & access (tenant-local) | tenant_users (global_user_id → employee link, tenant profile), roles, permissions, role_permissions, user_roles, user_permissions (overrides), record_permissions, devices (registered employee devices), audit_logs |
| CRM | clients, client_contacts, client_addresses, client_locations, client_geofences, client_contracts, client_price_lists, client_notes, client_documents |
| Suppliers | suppliers, supplier_contacts |
| People | departments, designations, employees, employee_documents, employee_contracts, employee_salary_records, employee_leave_types, employee_leave_requests, employee_assignments |
| Attendance | work_schedules, holidays, attendance_events, attendance_locations, attendance_records (daily computed), attendance_adjustments, employee_leave_records, geofence_events |
| Field service | service_requests, work_orders, work_order_assignments, client_visits, visit_events, service_tasks, task_time_logs, service_reports, service_report_photos, service_report_signatures, follow_up_tasks, service_approvals |
| Inventory | item_categories, item_brands, item_units, items, item_prices, item_suppliers, warehouses, stock_entries (ledger), stock_balances, stock_transfers, stock_reservations, item_serial_numbers, stock_adjustments, delivery_notes, delivery_note_items, material_consumptions, material_consumption_items |
| Purchasing | purchase_orders, purchase_order_items, purchase_receipts, purchase_receipt_items, purchase_returns, supplier_invoices, supplier_invoice_items, supplier_payments, supplier_payment_allocations |
| Sales | quotations, quotation_items, sales_orders, sales_order_items, sales_invoices, sales_invoice_items, recurring_invoice_schedules, credit_notes, credit_note_items, invoice_approvals, invoice_email_logs, customer_payments, payment_allocations |
| Finance | chart_of_accounts, journal_entries, journal_entry_lines, bank_accounts, cash_accounts, bank_transactions, bank_transfers, bank_reconciliations, expense_categories, expense_records, expense_approvals, expense_attachments, tax_transactions, opening_balances, posting_rules |
| Documents & messaging | documents, document_versions, email_logs, notifications, notification_preferences |
| Payroll (basic) | payroll_periods, payroll_records, payroll_components, payslips, payslip_items |

### 4.3 Key field lists

**clients**: client_code UNIQUE, company_name (legal_name), display_name, contact_person, telephone, email, address, city, country, payment_terms, currency_id, tax_category_id, credit_limit, status. Location/GPS lives in **client_locations** (one client → many locations): label/description, address, latitude NUMERIC(9,6), longitude NUMERIC(9,6), geofence_radius_meters (default 150), is_active.

**employees**: separated from login credentials. An employee may exist without a login. Optional `tenant_user_id` links to a login. Fields: employee_code, names, department_id, designation_id, branch_id, phone, email, hire_date, status, hourly_cost (for service-cost estimates; salary-restricted).

**attendance_events**: event_id, employee_id, event_type (PUNCH_IN, PUNCH_OUT, BREAK_START, BREAK_END), event_timestamp (device), server_timestamp, latitude, longitude, gps_accuracy, device_id, ip_address, geofence_id, location_validation_status (WITHIN_GEOFENCE, OUTSIDE_GEOFENCE, LOCATION_UNAVAILABLE, ACCURACY_INSUFFICIENT, SUSPICIOUS), capture_mode (LIVE, SYNCED_LATER), notes.

**items**: item_code, item_name, description, category_id, brand_id, model, unit_id, purchase_price, selling_price, currency_id, minimum_stock, track_serial_number, track_batch_number, warranty_months, is_active, item_type (STOCK, SERVICE, NON_STOCK).

**stock_entries**: every movement references its source document (`source_type`, `source_id`), item, warehouse, qty in/out, valuation rate, value, serial numbers. Flow: Purchase Receipt → Stock Entry → Warehouse Balance → Delivery Note / Consumption → Client. Serial-numbered items keep their serial from supplier receipt to customer delivery.

**sales_invoices**: invoice_type (MONTHLY_SUPPORT, MATERIAL_SALE, INSTALLATION, REPAIR, MAINTENANCE, OTHER_SERVICE); status (DRAFT, PENDING_APPROVAL, APPROVED, SENT, PARTIALLY_PAID, PAID, OVERDUE, CANCELLED); links to client, contract, sales order, work orders, delivery notes.

Representative tenant first migration (expand per phase):

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE company_profile (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name text NOT NULL, display_name text NOT NULL,
  base_currency char(3) NOT NULL DEFAULT 'DJF',
  default_locale varchar(10) NOT NULL DEFAULT 'fr',
  timezone varchar(64) NOT NULL DEFAULT 'Africa/Djibouti',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code varchar(60) NOT NULL UNIQUE, name varchar(120) NOT NULL, is_system_role boolean NOT NULL DEFAULT false);
CREATE TABLE permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code varchar(120) NOT NULL UNIQUE, description text);
CREATE TABLE user_roles (user_id uuid NOT NULL, role_id uuid NOT NULL REFERENCES roles(id), PRIMARY KEY (user_id, role_id));
CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_global_user_id uuid,
  action varchar(120) NOT NULL, entity_type varchar(100), entity_id uuid,
  before_data jsonb, after_data jsonb, ip_address inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_code varchar(40) UNIQUE,
  legal_name text NOT NULL, display_name text, email varchar(320), phone varchar(40),
  status varchar(20) NOT NULL DEFAULT 'ACTIVE', created_at timestamptz NOT NULL DEFAULT now()
);
```

---

## 5. PRISMA & MIGRATIONS

- Two schemas: `database/platform/prisma/schema.prisma` → `packages/platform-db/generated`; `database/tenant/prisma/schema.prisma` → `packages/tenant-db/generated`. Never one client that can point to either DB based on request input.
- Platform datasource env: `PLATFORM_DATABASE_URL` (runtime, role `sbg_platform_app`), `PLATFORM_MIGRATION_DATABASE_URL` (role `sbg_migrator`).
- Tenant client is constructed only by `TenantDatabaseManager` with a URL assembled server-side from the decrypted secret.
- Commands:
  ```
  npx prisma migrate deploy --schema database/platform/prisma/schema.prisma
  TENANT_DATABASE_URL="..." npx prisma migrate deploy --schema database/tenant/prisma/schema.prisma   # only from migration service/CLI
  npx prisma generate --schema database/platform/prisma/schema.prisma
  npx prisma generate --schema database/tenant/prisma/schema.prisma
  ```
- Tenant migrations are orchestrated by a CLI/worker job (`scripts/migrate-tenants`), **never** on web requests. Record per-tenant schema version centrally; support canary (one tenant first) then rollout; log in `tenant_migrations_log`.
- Use raw SQL migrations where Prisma can't express it (CHECK constraints, immutability triggers, partial indexes).

Representative platform models:

```prisma
model Tenant {
  id          String   @id @default(uuid()) @db.Uuid
  name        String
  slug        String   @unique @db.VarChar(63)
  status      String   @db.VarChar(20)
  createdAt   DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  memberships UserMembership[]
  database    TenantDatabase?
  @@map("tenants")
}
model User {
  id           String @id @default(uuid()) @db.Uuid
  email        String @db.VarChar(320)
  emailNormalized String @unique @map("email_normalized") @db.VarChar(320)
  passwordHash String @map("password_hash")
  status       String @default("INVITED")
  memberships  UserMembership[]
  @@map("users")
}
model UserMembership {
  id       String @id @default(uuid()) @db.Uuid
  userId   String @map("user_id") @db.Uuid
  tenantId String @map("tenant_id") @db.Uuid
  status   String @default("PENDING")
  user     User   @relation(fields: [userId], references: [id])
  tenant   Tenant @relation(fields: [tenantId], references: [id])
  @@unique([userId, tenantId])
  @@map("user_memberships")
}
model TenantDatabase {
  id           String @id @default(uuid()) @db.Uuid
  tenantId     String @unique @map("tenant_id") @db.Uuid
  host         String
  port         Int    @default(5432)
  databaseName String @unique @map("database_name")
  username     String
  secretRef    String @map("secret_ref")
  tenant       Tenant @relation(fields: [tenantId], references: [id])
  @@map("tenant_databases")
}
```

---

## 6. TENANT PROVISIONING SERVICE

Idempotent; runs as a durable BullMQ job; every step writes status/attempts/timestamps/safe error code to `tenant_provisioning_jobs`. Never log passwords or connection strings.

1. Validate name and slug (regex, reserved list, uniqueness).
2. Create `tenants` row with status PROVISIONING.
3. Allocate unique DB name `sbg_tenant_<short-id>` and role `sbg_app_<short-id>`.
4. Using `sbg_provisioner` (CREATEDB + CREATEROLE, **not superuser**): `CREATE ROLE ... LOGIN PASSWORD ...`, `CREATE DATABASE ... OWNER sbg_migrator`, `REVOKE CONNECT ON DATABASE ... FROM PUBLIC`.
5. Grant the tenant app role only CONNECT + USAGE on schema + DML on tables + default privileges for future tables. No DDL, no access to other tenant DBs.
6. Generate random password; encrypt (AES-256-GCM, `ENCRYPTION_KEY`) into `secret_ref` envelope; store only the envelope.
7. Run latest tenant migrations (as `sbg_migrator`).
8. Seed: company profile, currencies (DJF, USD, EUR), numbering series, system roles, permission catalogue, default chart of accounts, default warehouse, document templates (fr/en).
9. Create initial tenant admin user (or reuse existing global user) + membership + one-time invitation (email).
10. Create tenant storage prefix in MinIO (`tenants/<tenantId>/`) and folder policy.
11. Verify: connectivity, migration version, seed counts.
12. Set ACTIVE only if all checks pass; otherwise FAILED with retained diagnostics. Retry resumes from the failed step.

```ts
interface ProvisionTenantInput { name: string; slug: string; adminEmail: string; defaultLocale: string; timezone: string; baseCurrency: string; }
interface ProvisionTenantResult { tenantId: string; slug: string; status: "ACTIVE" | "FAILED"; invitationSent: boolean; }
```

Also provide a CLI (`pnpm sbg tenant:create --name ... --slug ...`) for bootstrap before the UI exists, and `tenant:suspend`, `tenant:migrate`, `tenant:backup`, `tenant:restore`.

### 6.1 Database roles

| Role | Purpose | Restrictions |
|---|---|---|
| postgres (superuser) | Container bootstrap only | Never used by app, worker, or provisioning at runtime |
| sbg_provisioner | Create tenant DBs/roles | CREATEDB, CREATEROLE, no superuser; used only by provisioning worker |
| sbg_migrator | Owns schemas, runs migrations | Not used by request handling |
| sbg_platform_app | Runtime access to sbg_platform | DML only on platform tables |
| sbg_app_<tenant> | Runtime access to one tenant DB | No superuser/CREATEDB, CONNECT only to its DB |

---

## 7. TENANT RESOLUTION, AUTHENTICATION, AUTHORIZATION

### 7.1 API routing

- Global: `/api/v1/auth/*` (login, logout, me, MFA, password reset, invitation accept), `/api/v1/me/tenants`.
- Platform: `/api/v1/platform/*` — `PlatformAdminGuard`.
- Tenant: `/api/v1/t/:tenantSlug/*` — slug from the **route path only**. Never from body, query or custom header.

### 7.2 Resolution sequence (before any tenant query)

1. Parse & normalize slug from route. 2. Reject malformed/reserved. 3. Look up in `sbg_platform.tenants` (cache short TTL, invalidate on status change). 4. Status must be ACTIVE. 5. Authenticate global user. 6. Require ACTIVE membership. 7. Resolve tenant DB record + decrypt secret. 8. Get pooled client. 9. Attach immutable `TenantContext`. 10. Permission checks → controller.

Non-member or unknown tenant → `404` with a generic body (don't reveal tenant existence); suspended → `403` generic.

| Component | Responsibility |
|---|---|
| TenantResolverMiddleware | Extract/validate slug, resolve registry record |
| AuthenticationGuard | Validate session, global user status |
| TenantMembershipGuard | Require ACTIVE membership |
| TenantContextService | Request-scoped verified tenant id/slug/db identity |
| TenantModuleGuard | Plan/module entitlement |
| PermissionGuard | Tenant-local role + record permissions |
| PlatformAdminGuard | Platform-only routes |

### 7.3 Identity & sessions

- One global login identity; tenant membership grants access; tenant-local employee profile and roles; different roles per tenant; tenant admins cannot create platform admins.
- Login: validate credentials → status, throttling, progressive delay, lockout (e.g. 5 failures → 15 min) → MFA if enabled → issue session cookie (`HttpOnly; Secure; SameSite=Lax; Path=/`), rotate id on login/privilege change. Store session hash in `user_sessions`; revocation is immediate. Idle timeout (configurable, default 30 min; PWA may use longer with device registration) + absolute timeout.
- CSRF: double-submit token or Origin/Referer check on all state-changing cookie-authenticated requests.
- MFA required for platform admins; strongly recommended (configurable mandatory) for tenant owners and finance roles.
- NestJS must `trust proxy` (two hops: host Nginx → sbg-nginx) so client IP and HTTPS are correct.

### 7.4 Roles (seeded system roles per tenant; editable copies allowed)

| Role | Main responsibility |
|---|---|
| Tenant Owner / Super Admin | Full tenant administration and business access |
| General Manager | Management and business reports |
| Finance Manager | Finance, invoices, payments, reports, approved financial settings |
| Accountant | Accounting operations within granted scope |
| Technical Manager | Technical operations, work orders, service reporting, operational dashboards |
| Service Coordinator | Assign and monitor visits |
| Technician | Own attendance, assigned jobs, visits, time logs, allowed stock movements, service reports; **no bank, profit or salary access** |
| Sales Manager | Quotations and sales |
| Sales Employee | Draft quotations and invoices |
| Store Manager | Purchasing, receipts, stock, delivery |
| Storekeeper | Material receipts and delivery |
| HR Manager | Employees and attendance |
| Platform Super Admin (platform-level) | Tenant lifecycle, plans, configuration, health. **No automatic access to tenant business data** — only via time-limited, reason-coded, audited `support_access_grants` |

### 7.5 Critical security matrix (must be enforced in API + tested)

| Function | Technician | Finance | Admin |
|---|---|---|---|
| Own attendance | Yes | Yes | Yes |
| Own tasks | Yes | Optional | Yes |
| All employee tasks | No | No | Yes |
| Client details | Limited (name, locations, contacts for assigned jobs) | Yes | Yes |
| Create service reports | Yes | No | Yes |
| View bank balances | No | Yes | Yes |
| View company profit | No | Yes | Yes |
| Create draft invoice | Optional (permission) | Yes | Yes |
| Approve invoices | No | If authorized | Yes |
| Record payments | No | Yes | Yes |
| View expenses | No | If authorized | Yes |
| View salaries | No | Restricted | Yes |
| View financial reports | No | If authorized | Yes |

Permission model: RBAC (multiple roles per user) + per-user overrides + department/employee/record-level restrictions + approval authority limits (e.g. invoice approval up to amount X). Financial data must be unreachable for unauthorized users through API responses, exports, document URLs and search endpoints (field-level filtering in serializers, not just route guards). Sensitive actions (changing bank details, modifying approved invoices, adjusting journal entries) require step-up re-authentication and are audited.

### 7.6 Security requirements checklist

Argon2id hashing; HTTPS-only; secure cookies; optional/required 2FA; RBAC + record permissions; login throttling; lockout; CSRF; parameterized queries only (no string-built SQL; `$queryRaw` with tagged templates only); XSS protection (React escaping, strict CSP, sanitized rich text); file upload validation (MIME sniffing, size limits, extension allowlist, images re-encoded, stored privately); encrypted secrets; audit logs (login, failed login, membership/role changes, exports, support access, approvals, financial changes, before/after data); restricted admin access; session revocation; automatic logout after inactivity; security headers (HSTS, CSP, X-Content-Type-Options, Referrer-Policy, frame-ancestors); never expose DB credentials, secret refs, internal hostnames or raw SQL errors.

---

## 8. TENANT DATABASE CONNECTION MANAGER

```ts
interface TenantDatabaseManager {
  getClient(tenantId: string): Promise<TenantPrismaClient>;
  invalidate(tenantId: string): Promise<void>;
  healthCheck(tenantId: string): Promise<"UP" | "DOWN">;
  shutdown(): Promise<void>;
}
```

- Key cache by verified tenant id + `config_version`; never by user-supplied names.
- Reuse clients; per-tenant pool cap (`connection_limit`, default 5) and global budget (sum across api replicas + workers + migrations < PostgreSQL `max_connections` minus headroom). LRU with max size and idle eviction (disconnect safely).
- Connection + statement timeouts. Circuit-break a failing tenant DB so other tenants are unaffected.
- Invalidate on credential rotation / migration.
- Workers resolve tenant context per job independently; no inherited connections.
- Add PgBouncer later if the connection pattern requires it.

---

## 9. BUSINESS MODULE REQUIREMENTS (tenant scope)

### 9.1 CRM & suppliers
Client list/search/filters; multiple contacts, addresses and GPS locations with geofences per client; contracts; price lists; notes; documents; full **client history** page (Section 11.1). Supplier master with contacts, item relationships, purchase history.

### 9.2 Employees / HR
Departments, designations, profiles, documents, contracts, salary history (restricted), leave types and requests (basic), assignments. Employee ↔ login link optional.

### 9.3 Attendance & GPS
- Attendance screen (PWA): Punch In, Punch Out, Break Start, Break End, current GPS location (with accuracy), attendance history.
- Record server timestamp and device timestamp separately; record capture mode (live vs. synced later).
- Working hours computed from validated events + approved schedules, net of breaks, leave and holidays. Late arrivals and overtime computed from schedule.
- Corrections via approved `attendance_adjustments`; originals retained.
- GPS is not proof of presence: flag accuracy, missing permission, possible spoofing (impossible speed between events, mock-location hints, repeated identical coordinates).

### 9.4 Geofencing
Each client location: latitude, longitude, radius, description, active flag. On visit punch-in, compute Haversine distance and classify: within geofence / outside / location unavailable / accuracy insufficient (accuracy > radius or > configurable threshold) / suspicious. Outside or suspicious → explanation required + management review queue.

### 9.5 Field service workflow
Assigned work order → employee selects client/location → GPS captured → geofence validation → visit punch IN → work description → material usage/delivery → work completion report (photos) → client signature (canvas) → punch OUT → management review → approved service record (immutable; changes via amendment record).
- A visit/work order supports multiple employees, each with individual time logs.
- Offline: service report drafts and pending punches saved in IndexedDB and synced; synced events are flagged.
- Service requests → work orders → tasks → time logs → reports → follow-ups → approvals.

### 9.6 Inventory
Items, categories, brands, units, price history, warehouses, stock ledger (`stock_entries`) linked to source documents, balances, transfers, reservations, serial numbers (end-to-end), adjustments (approved), delivery notes, material consumption. Moving weighted-average valuation (FIFO configurable later). Minimum-stock alerts.

### 9.7 Purchasing
Purchase orders → receipts (partial) → supplier invoices → supplier payments with allocations (partial). Purchase returns. Outstanding supplier balances.

### 9.8 Sales & invoicing
Quotations (approval) → sales orders → delivery → invoices; recurring support invoices from contracts (scheduled job, **duplicate-generation protection** via unique (contract_id, period) + management approval before sending); credit notes; invoice approval rules; PDF invoices (fr/en templates); email sending with logs; customer payments with allocations (partial); overdue status job.

### 9.9 Accounting engine (`packages/accounting`, pure + exhaustively unit-tested)
- Every posted financial transaction produces a balanced journal entry (**Σ debit = Σ credit**, enforced in code and by a DB constraint trigger at post time).
- Posting rules are configurable per tenant (`posting_rules` mapping events → accounts), seeded with defaults.
- Posted entries immutable; cancellation creates a reversing entry. Closed periods reject postings.
- Reference postings (must be tests):

| Event | Debit | Credit |
|---|---|---|
| Customer invoice 100,000 DJF | Accounts Receivable 100,000 | Sales Revenue 100,000 (+ tax payable if taxed) |
| Customer payment into BCI | BCI Bank 100,000 | Accounts Receivable 100,000 |
| Office rent 50,000 DJF | Rent Expense 50,000 | Bank 50,000 |
| Transfer BCI → CAC 50,000 | CAC Bank 50,000 | BCI Bank 50,000 (no P&L effect) |
| Purchase receipt/invoice 30,000 (perpetual) | Inventory 30,000 | Accounts Payable 30,000 |
| Delivery of stock to customer | COGS (at weighted-avg cost) | Inventory |
| Supplier payment | Accounts Payable | Bank/Cash |

- **Multi-currency**: per-transaction currency, amount, rate, rate date, base amount; foreign-currency invoices, receipts and bank accounts; realized FX gain/loss on settlement; period-end revaluation (posted as separate entries); historical rates table. Posted transactions are never recalculated when rates change. Base currency configurable by authorized admins only before any postings exist.
- Opening balances import. Bank reconciliation. Expenses with approval and attachments. Tax transactions.

### 9.10 Payroll (basic)
Payroll periods, salary records, components (allowances/deductions), payslips with items, PDF payslip (fr/en), payroll journal posting. Detailed formulas are out of scope (to be specified later) — keep components data-driven.

### 9.11 Financial statements & reports
General Ledger, Trial Balance, Profit & Loss, Balance Sheet, Cash Flow, AR Aging, AP Aging, Bank Book, Cash Book, Customer Ledger, Supplier Ledger, Tax Reports, Inventory Valuation, COGS, Gross Profit. All support date-range filtering and **drill-down to source transactions**. Export Excel, CSV, PDF.

---

## 10. BUSINESS WORKFLOWS

**Monthly IT support:** register client → create support contract → amount & billing frequency → assign technicians → record visits → record time → monthly service summary → generate monthly invoice (recurring, duplicate-protected) → approve & send → record payment → outstanding balance updates.

**Material resale:** register supplier → PO → receipt → stock update → quotation → approve quotation → confirm order → deliver → invoice → payment → product profit.

**Installation project:** customer request → quotation (products + installation services) → assign technicians → schedule → attendance & visits → consumed materials → technician hours → installation photos → customer signature → approve completion → final invoice → payment.

---

## 11. MANAGEMENT REPORTING

### 11.1 Client-wise
All visits (date/time, employee), work requested/completed, total hours, materials delivered, materials consumed (and remaining with client), installation charges, contract history, invoices, payments, outstanding balance, total revenue, material cost, estimated service cost, client profitability.

### 11.2 Employee-wise
Daily/monthly attendance, working hours, absences, late arrivals, overtime, number of visits, completed/pending tasks, client-wise hours, material deliveries, service report history, productivity.

### 11.3 Supplier-wise
Total purchases, products, purchase prices, returns, payments, outstanding balances, invoices, history, price comparison.

### 11.4 Profitability
Company, client, project, invoice, product, employee/project cost analysis.
- Product: Sales value − COGS = Gross product profit.
- Client: Revenue − Material cost − Allocated direct service cost (hours × employee hourly cost) = Estimated client contribution.
- UI must label **actual accounting profit** (from GL) separately from **estimated operational profitability**.

### 11.5 Dashboards
Management: business overview, operational statistics, financial KPIs (permission-gated). Finance: receivables, payables, bank/cash balances, overdue invoices, cash flow. Technician: today's assignments, attendance status.

---

## 12. UI / UX

- Professional modern enterprise UI; blue/white/grey palette; light/dark themes; responsive (desktop, tablet, mobile); consistent navigation; professional data tables (sorting, pagination, column filters); advanced search; export Excel/CSV/PDF; print-friendly documents; notification centre.
- French/English switching (per user, default from tenant); translated labels and document templates; locale-aware currency/date/number formatting (e.g. `fr-DJ`/`en`), DJF with 0 decimals by default (currency `decimal_places` configurable).
- Tenant switcher for users with multiple memberships.

### 12.1 Navigation (tenant)
- **Dashboard**: Business overview, Operational statistics, Financial KPIs
- **Customers**: Client list, Client locations, Contracts, Customer history
- **Field Operations**: Service requests, Work orders, Client visits, Service reports, GPS map
- **Employees**: Employee list, Attendance, Working hours, Leave management, Employee performance
- **Products & Inventory**: Items, Categories, Warehouses, Stock movements, Deliveries
- **Purchasing**: Suppliers, Purchase orders, Purchase receipts, Supplier invoices, Supplier payments
- **Sales**: Quotations, Sales orders, Customer invoices, Recurring invoices, Customer payments
- **Finance & Accounting**: Chart of accounts, Bank accounts, Cash accounts, Expenses, Journal entries, General ledger
- **Reports**: Client, Employee, Supplier, Inventory, Profit & Loss, Balance Sheet, Cash Flow
- **Administration**: Users, Roles & permissions, Company settings, Languages, Currencies, Audit logs

Menu items are hidden by permission, but hiding is cosmetic — the API enforces.

### 12.2 Route map
```
/platform/login  /platform/tenants  /platform/tenants/new  /platform/tenants/:tenantId
/platform/users  /platform/audit  /platform/health
/login  (global)   /select-tenant
/:tenantSlug/dashboard   /:tenantSlug/clients ...   /:tenantSlug/finance/...
/:tenantSlug/settings/company  /:tenantSlug/settings/users  /:tenantSlug/settings/roles
/:tenantSlug/m/...   (employee PWA; manifest scope per tenant path)
```

### 12.3 Platform admin screens
Login + MFA; tenant list (name, slug, status, created, plan, DB health); create-tenant wizard (name, slug, admin email, locale, timezone, base currency); tenant detail (provisioning progress, schema version, subscription, safe diagnostics); user & membership lookup, invitation status, lock/revoke; platform audit + provisioning history; system health (API, worker, Redis, PostgreSQL, MinIO).

---

## 13. API DESIGN

Versioned REST under `/api/v1`. Tenant resources under `/api/v1/t/:tenantSlug/`:
`users, roles, employees, attendance, locations, clients, contracts, service-requests, work-orders, visits, tasks, service-reports, items, warehouses, stock, suppliers, purchases, quotations, sales-orders, invoices, payments, bank-accounts, expenses, accounting, reports, payroll, files, notifications, audit-logs, settings`.

Every endpoint enforces: authentication, authorization (permission + record scope), input validation (DTO/zod; reject unknown fields), pagination (cursor or page/limit with max), transaction integrity (DB transactions for multi-row writes), audit logging where applicable, consistent error shape `{ error: { code, message, details?, correlationId } }` with no internal details. OpenAPI documentation generated from code. Idempotency keys on payment/posting/PWA-sync endpoints.

Files: upload via API → MinIO; download via API permission check then short-lived signed URL (≤ 5 min) or streamed. No public bucket.

---

## 14. DEPLOYMENT (Docker Compose on the existing VPS)

### 14.1 Existing VPS facts (snapshot 2026-11-24)

- Host `srv1305637`, public IPv4 **187.124.176.238**, 8 vCPU, 31 GiB RAM (≈26 GiB available), 387 GB disk (7% used), no swap. Docker 29.6.1, Compose v5.3.0.
- **Host Nginx (systemd) owns ports 80 and 443** and routes: cms.nexusrajan.com→127.0.0.1:8888, erp.nexusrajan.com→127.0.0.1:8080, sg.nexusrajan.com→127.0.0.1:8000, shop1.nexusrajan.com→php-fpm 127.0.0.1:9000, tr.nexusrajan.com→127.0.0.1:8010. Certificates by certbot (`--nginx`, "managed by Certbot").
- Ports in use: 22, 53 (local), 80, 443, 3306, 8000, 8010, 8080, 8888, 9000 (local). **18080 is free** → reserved for SBG.
- Images already present: `postgres:16-alpine`, `redis:7-alpine`, `nginx:1.27-alpine`.
- DNS: `sbg.nexusrajan.com` **does not resolve yet** — an A record to 187.124.176.238 must be created before TLS.

### 14.2 Rules for SBG on this VPS

- Compose project name `sbg`, path `/opt/sbg` (code + `.env`), dedicated network `sbg_internal` (+ `sbg_data`, both `internal: true` except the one nginx needs for the port binding).
- **Only one published port: `127.0.0.1:18080` → sbg-nginx.** PostgreSQL, Redis, MinIO, api, web, worker publish nothing. Never bind `0.0.0.0`.
- SBG does **not** bind 80/443 and does **not** run certbot inside containers. TLS is the host's job (Section 15).
- Resource limits on every service; restart `unless-stopped`; health checks; non-root users; json-file log rotation (`max-size: 10m`, `max-file: 5`); pinned image tags.

### 14.3 docker-compose.yml (production baseline — complete with build args, healthchecks commands, etc.)

```yaml
name: sbg
x-logging: &logging
  driver: json-file
  options: { max-size: "10m", max-file: "5" }

services:
  sbg-nginx:
    image: nginx:1.27-alpine
    ports: ["127.0.0.1:18080:80"]
    volumes: ["./infrastructure/nginx/sbg.conf:/etc/nginx/conf.d/default.conf:ro"]
    depends_on: [web, api]
    networks: [edge, internal]
    restart: unless-stopped
    logging: *logging

  web:
    build: { context: ., dockerfile: infrastructure/docker/web.Dockerfile }
    environment:
      NODE_ENV: production
      API_INTERNAL_URL: http://api:4000
      PUBLIC_APP_URL: https://sbg.nexusrajan.com
    networks: [internal]          # no DB credentials in the web container
    restart: unless-stopped
    logging: *logging

  api:
    build: { context: ., dockerfile: infrastructure/docker/api.Dockerfile }
    env_file: .env
    depends_on:
      postgres: { condition: service_healthy }
      redis: { condition: service_healthy }
    networks: [internal, data]
    restart: unless-stopped
    logging: *logging

  worker:
    build: { context: ., dockerfile: infrastructure/docker/worker.Dockerfile }
    env_file: .env
    depends_on: [postgres, redis]
    networks: [internal, data]
    restart: unless-stopped
    logging: *logging

  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_PASSWORD_FILE: /run/secrets/pg_superuser_password
    secrets: [pg_superuser_password]
    volumes:
      - sbg_pg_data:/var/lib/postgresql/data
      - ./infrastructure/docker/postgres-init:/docker-entrypoint-initdb.d:ro   # creates sbg_platform + roles
    command: ["postgres", "-c", "max_connections=200", "-c", "shared_buffers=1GB"]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U postgres"], interval: 10s, retries: 5 }
    networks: [data]
    restart: unless-stopped
    logging: *logging

  redis:
    image: redis:7-alpine
    command: ["sh", "-c", "redis-server --appendonly yes --requirepass \"$$REDIS_PASSWORD\""]
    env_file: .env
    volumes: ["sbg_redis_data:/data"]
    healthcheck: { test: ["CMD-SHELL", "redis-cli -a \"$$REDIS_PASSWORD\" ping"], interval: 10s }
    networks: [internal]
    restart: unless-stopped
    logging: *logging

  minio:
    image: minio/minio:<pinned-release>
    command: server /data
    env_file: .env               # MINIO_ROOT_USER / MINIO_ROOT_PASSWORD
    volumes: ["sbg_minio_data:/data"]
    networks: [data]
    restart: unless-stopped
    logging: *logging

volumes: { sbg_pg_data: {}, sbg_redis_data: {}, sbg_minio_data: {} }
secrets:
  pg_superuser_password: { file: ./secrets/pg_superuser_password }
networks:
  edge: {}                       # only sbg-nginx; needed for the host port binding
  internal: { internal: true }
  data: { internal: true }
```

(Worker needs outbound SMTP: give it an extra non-internal network or put SMTP relay config accordingly. Add resource limits, e.g. api/worker `mem_limit: 2g`, postgres `4g`, web `1g`.)

### 14.4 Internal Nginx (`infrastructure/nginx/sbg.conf`)

```nginx
# Trust the host Nginx's scheme header; the hop between them is plain HTTP on 127.0.0.1.
map $http_x_forwarded_proto $fwd_proto { default $http_x_forwarded_proto; "" $scheme; }
map $http_upgrade $connection_upgrade { default upgrade; "" close; }

upstream sbg_web { server web:3000; keepalive 16; }
upstream sbg_api { server api:4000; keepalive 16; }

server {
  listen 80;
  server_name _;
  client_max_body_size 25m;
  server_tokens off;

  location = /healthz { access_log off; return 200 "ok\n"; }

  location /api/ {
    proxy_pass http://sbg_api;          # no trailing slash: Nest global prefix is /api/v1
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $http_x_real_ip;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $fwd_proto;
    proxy_set_header Connection "";
    proxy_read_timeout 120s;
  }

  location / {
    proxy_pass http://sbg_web;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $http_x_real_ip;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $fwd_proto;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
  }
}
```

### 14.5 Environments
Separate **development** (local, `docker-compose.dev.yml`, hot reload, ports on localhost), **testing/staging** (separate compose project `sbg-staging`, separate DBs, port 18081, hostname e.g. `sbg-staging.nexusrajan.com` — optional), **production**. Never share credentials between environments. Production DB credentials never reach the web container.

---

## 15. MANUAL NGINX INTEGRATION GUIDE (host Nginx → SBG)

Run as root on the VPS **after** the SBG stack is up and `curl -fsS http://127.0.0.1:18080/healthz` returns `ok`. This touches only a new site file; existing sites are not modified.

### Step 1 — DNS
Create an **A record**: `sbg.nexusrajan.com → 187.124.176.238` (no AAAA unless IPv6 is intended). Verify:
```bash
dig +short A sbg.nexusrajan.com        # must print 187.124.176.238
```

### Step 2 — Back up current Nginx config and record baseline
```bash
tar czf /root/nginx-backup-$(date +%F-%H%M).tgz /etc/nginx
nginx -t 2>&1 | tee /root/nginx-t-before.txt     # existing warnings (cms duplicate, http2 deprecation) are pre-existing; do not fix them here
ss -ltnp | grep ':18080'                          # must show 127.0.0.1:18080 only (docker-proxy)
```

### Step 3 — Create the HTTP site (certbot will add HTTPS)
`/etc/nginx/sites-available/sbg.nexusrajan.com`:
```nginx
server {
    listen 80;
    listen [::]:80;
    server_name sbg.nexusrajan.com;

    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:18080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 120s;
    }
}
```
```bash
ln -s /etc/nginx/sites-available/sbg.nexusrajan.com /etc/nginx/sites-enabled/sbg.nexusrajan.com
nginx -t && systemctl reload nginx          # reload, never restart
curl -I http://sbg.nexusrajan.com/healthz  # expect 200
```

### Step 4 — TLS certificate (same method as existing sites)
```bash
certbot --nginx -d sbg.nexusrajan.com --redirect
nginx -t && systemctl reload nginx
systemctl list-timers | grep -i certbot     # confirm auto-renewal timer exists
certbot renew --dry-run
```

### Step 5 — Harden the HTTPS block
Edit the `server { listen 443 ssl; ... }` block certbot generated and add (use the `http2 on;` directive — **not** `listen ... http2`, which is deprecated and causes the "protocol options redefined" warnings seen on this server):
```nginx
    http2 on;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
```
In that block's `location /`, set `proxy_set_header X-Forwarded-Proto https;`. (CSP is set by the application.)
```bash
nginx -t && systemctl reload nginx
```

Expected final shape of the file:
```nginx
server {
    server_name sbg.nexusrajan.com;
    client_max_body_size 25m;
    http2 on;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;

    location / {
        proxy_pass http://127.0.0.1:18080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 120s;
    }

    listen 443 ssl; # managed by Certbot
    ssl_certificate /etc/letsencrypt/live/sbg.nexusrajan.com/fullchain.pem; # managed by Certbot
    ssl_certificate_key /etc/letsencrypt/live/sbg.nexusrajan.com/privkey.pem; # managed by Certbot
    include /etc/letsencrypt/options-ssl-nginx.conf; # managed by Certbot
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem; # managed by Certbot
}
server {
    if ($host = sbg.nexusrajan.com) { return 301 https://$host$request_uri; } # managed by Certbot
    listen 80;
    listen [::]:80;
    server_name sbg.nexusrajan.com;
    return 404; # managed by Certbot
}
```

### Step 6 — Verify
```bash
curl -I https://sbg.nexusrajan.com/healthz            # 200, HSTS header present
curl -I http://sbg.nexusrajan.com/                     # 301 → https
curl -s https://sbg.nexusrajan.com/api/v1/health       # API health JSON
for h in cms erp sg shop1 tr; do curl -s -o /dev/null -w "$h %{http_code}\n" https://$h.nexusrajan.com/; done   # other sites unchanged
```
Confirm in the app: login cookie has `Secure`; API logs show the real client IP and `https` protocol.

### Rollback
```bash
rm /etc/nginx/sites-enabled/sbg.nexusrajan.com
nginx -t && systemctl reload nginx
# full restore if ever needed: tar xzf /root/nginx-backup-<stamp>.tgz -C / && nginx -t && systemctl reload nginx
```

---

## 16. BACKUP, DISASTER RECOVERY, MONITORING, OPERATIONS

### 16.1 Backup & restore
- Back up `sbg_platform` and **each tenant DB independently** (`pg_dump -Fc` per database) so one tenant can be restored without touching others. Daily full dumps at minimum; MinIO bucket backed up daily.
- Encrypt backups (age/GPG) before they leave the host; copy offsite (rclone to an S3-compatible/remote target — target to be chosen by user). Retention tiers: 7 daily, 4 weekly, 12 monthly. Remote copies are never auto-deleted because a local record was removed.
- RPO 15 min / RTO 4 h targets require WAL archiving + PITR (pgBackRest or WAL-G). Implement in Phase 8; **do not claim PITR until a restore drill proves it**.
- Integrity verification (restore each nightly dump into a scratch DB weekly; `pg_restore --list` daily). Documented periodic restore tests with measured recovery time.
- Scripts: `backup-all.sh`, `backup-tenant.sh <slug>`, `restore-tenant.sh <slug> <file>`, run by host cron/systemd timer or a backup container.

### 16.2 Monitoring
API latency/error rate, queue depth, job failures, provisioning duration; PostgreSQL connections, pool wait, slow queries, disk usage, backup age. Structured logs with tenant id + correlation id; never passwords, tokens, secrets or connection strings. Alerts on repeated auth failures, cross-tenant lookup attempts (membership denials), privilege changes, backup failures. Health endpoints: `/healthz` (nginx), `/api/v1/health` (liveness), `/api/v1/health/ready` (DB/Redis).

### 16.3 Support access
Platform staff get no tenant data by default. Exceptional access = explicit tenant authorization + narrow scope + time limit + reason code + immutable audit.

---

## 17. IMPLEMENTATION PHASES (with exit criteria)

**Phase 0 — Platform foundation (multi-tenant core)**
1. Monorepo, tooling, lint, test setup, local Docker dev env.
2. Platform schema & migrations → registry, global users, memberships, DB metadata work.
3. Tenant base schema & migrations → new tenant DB initialises reproducibly.
4. Separate Prisma clients → cannot be confused (type-level separation + test).
5. Provisioning service + CLI → automated, idempotent, recoverable.
6. Tenant URL resolver → only registered ACTIVE slugs resolve.
7. Authentication & membership (sessions, Argon2id, throttling, lockout, CSRF, MFA for platform admins).
8. Tenant DB manager → pooled, bounded, reused, invalidated safely.
9. Docker Compose + internal Nginx → stack starts with private services, only 127.0.0.1:18080 published.
10. Platform admin UI → create/inspect tenants.
11. **Two-tenant isolation tests** (Section 18.1) pass.

**Phase 1 — Tenant foundation:** tenant users, roles & permissions (catalogue + system roles + overrides), company settings, branches, languages (fr/en switching), currencies & exchange rates, numbering series, audit logs, tenant admin screens.
*First milestone (user acceptance):* admin logs in; management creates users and assigns permissions; finance and technical users have separate access; clients created with GPS coordinates; employees created and given logins; FR/EN switching works; runs on desktop and mobile; database backup and restore work.

**Phase 2 — CRM & HR:** clients, locations/geofences, contacts, contracts (records), suppliers, departments, designations, employees & profiles.

**Phase 3 — Attendance & field service:** PWA, GPS attendance, geofencing, service requests, work orders, multi-employee assignments, visits, tasks, time logs, service reports, photos, signatures, offline drafts, management review, GPS map.

**Phase 4 — Inventory & purchasing:** items, warehouses, stock ledger, weighted-average valuation, serial numbers, POs, receipts, supplier invoices (records), deliveries, consumption, transfers, adjustments.

**Phase 5 — Accounting engine (moved before invoicing goes live):** chart of accounts, journals, posting rules, period control, reversal, multi-currency, FX. *Must be complete and tested before real invoices or financial transactions are recorded.*

**Phase 6 — Sales & invoicing:** quotations, sales orders, recurring support invoices, material/installation invoices, approvals, PDFs, email, customer payments & allocations, credit notes — all posting through the engine.

**Phase 7 — Finance:** supplier payments, bank & cash accounts, transfers, expenses with approvals, reconciliation, opening balances, financial statements (Section 9.11).

**Phase 8 — Reporting:** management/finance dashboards, client/employee/supplier/inventory reports, profitability, exports.

**Phase 9 — Payroll & finalisation:** basic payroll & PDF payslips, WAL/PITR backups, final security review, performance testing (target: p95 < 500 ms for list endpoints at 50 concurrent users per tenant), production deployment (Section 14–15), documentation.

---

## 18. TESTING & ACCEPTANCE CRITERIA

The software is not complete because screens exist. All of the following are automated tests (integration tests against real PostgreSQL) unless marked manual.

### 18.1 Tenant isolation (Phase 0 — mandatory)

| Item | Tenant A | Tenant B |
|---|---|---|
| URL | /alpha | /beta |
| Database | sbg_tenant_alpha | sbg_tenant_beta |
| DB role | sbg_app_alpha | sbg_app_beta |
| Admin | admin-alpha@example.test | admin-beta@example.test |
| Seeded client | ALPHA-ONLY client | BETA-ONLY client |

- Both tenants created via platform admin (UI/API); two DBs and two restricted roles exist; both at the expected schema version.
- Alpha admin creates a client; Beta admin creates a different client.
- Alpha client requested via Beta URL + Beta session → not returned (and vice versa).
- Alpha session against `/api/v1/t/beta/...` → 404/403 safe response.
- `sbg_app_alpha` cannot connect to `sbg_tenant_beta` (DB-level test).
- Suspended tenant's routes reject access; other tenant keeps working.
- Stopped/unreachable tenant DB does not affect the other tenant.
- Tenant DB credentials absent from browser responses, frontend bundles (grep build output) and logs.
- Backup + restore of one tenant leaves the other unchanged.

### 18.2 Financial
Every posted journal balances; customer payments reduce receivables; supplier payments reduce payables; bank transfers don't affect P&L; inventory purchases/sales update accounting (Inventory, AP, COGS); foreign-currency transactions keep historical rates; FX gain/loss correct on settlement; cancellations produce reversals; posted entries cannot be updated/deleted (DB trigger test); closed periods reject postings; recurring invoice generation cannot duplicate a period.

### 18.3 Field service
Attendance stores employee, date, time, GPS, device & server timestamps; visits capture entry/exit; geofence classification correct (unit tests on Haversine and all five statuses); visit duration correct; multiple employees per work order with individual time logs; material deliveries and consumption update inventory separately (5 delivered / 3 installed / 2 remaining); approved reports cannot be silently modified; offline-synced events flagged.

### 18.4 Security
Technicians cannot access bank accounts, financial statements, profit, or salaries (API-level tests per endpoint, including exports, search and file URLs); invoice approval rules and amount limits enforced; API permissions match screen permissions (generated matrix test); audit logs capture important changes; lockout after failed logins; CSRF rejection; session revocation immediate; no raw SQL errors leaked.

### 18.5 Reporting
Client-wise material reports match delivery/consumption records; client service reports match approved work reports; employee hours match attendance and approved time logs; supplier reports match purchase records; P&L and balance sheet agree with the general ledger; trial balance totals equal.

### 18.6 Deployment (manual checklist)
DNS resolves; TLS valid with auto-renew; only 127.0.0.1:18080 published by SBG; PostgreSQL/Redis/MinIO unreachable from the internet; secrets not in git; health checks green; other VPS sites still return their usual status codes; backups produced and a restore drill recorded.

---

## 19. CONFIGURATION (`.env.example` — values are placeholders, never commit real secrets)

```
NODE_ENV=production
PUBLIC_APP_URL=https://sbg.nexusrajan.com
API_INTERNAL_URL=http://api:4000
API_PORT=4000
TRUST_PROXY_HOPS=1   # sbg-nginx rewrites X-Forwarded-For to the real client IP (from X-Real-IP)

PLATFORM_DATABASE_URL=postgresql://sbg_platform_app:<secret>@postgres:5432/sbg_platform
PLATFORM_MIGRATION_DATABASE_URL=postgresql://sbg_migrator:<secret>@postgres:5432/sbg_platform
TENANT_PROVISIONER_DATABASE_URL=postgresql://sbg_provisioner:<secret>@postgres:5432/postgres
TENANT_MIGRATOR_PASSWORD=<secret>
TENANT_DB_HOST=postgres
TENANT_DB_PORT=5432
TENANT_POOL_SIZE=5
TENANT_CLIENT_CACHE_MAX=50

REDIS_PASSWORD=<secret>
REDIS_URL=redis://:<secret>@redis:6379

SESSION_SECRET=<secret>
ENCRYPTION_KEY=<32-byte base64 secret>
SESSION_IDLE_MINUTES=30
SESSION_ABSOLUTE_HOURS=12

OBJECT_STORAGE_ENDPOINT=http://minio:9000
OBJECT_STORAGE_BUCKET=sbg-private
OBJECT_STORAGE_ACCESS_KEY=<secret>
OBJECT_STORAGE_SECRET_KEY=<secret>
MINIO_ROOT_USER=<secret>
MINIO_ROOT_PASSWORD=<secret>

SMTP_HOST=<smtp-host>
SMTP_PORT=587
SMTP_USERNAME=<secret>
SMTP_PASSWORD=<secret>
SMTP_FROM="SBG <no-reply@nexusrajan.com>"

DEFAULT_LOCALE=fr
DEFAULT_TIMEZONE=Africa/Djibouti
DEFAULT_BASE_CURRENCY=DJF
GEOCODING_PROVIDER=nominatim
```

Tenant connection strings are assembled only in trusted server code after decrypting the tenant's secret. There is **no** global `TENANT_DATABASE_URL` at runtime (only used by the migration CLI for a single target).

---

## 20. RISKS & CONTROLS

| Risk | Control |
|---|---|
| Cross-tenant data leakage | Server-side resolution, membership guard, distinct DB roles, negative integration tests |
| Unbounded PostgreSQL connections | Per-tenant pool caps, global budget, client reuse, PgBouncer when needed |
| Provisioning partially fails | Durable job state, idempotent steps, retries, FAILED state, cleanup workflow |
| Migration breaks some tenants | Version registry, staging, canary rollout, compatibility window, restore plan |
| Secret exposure | Encrypted envelopes, no secrets in logs/responses, least privilege |
| Platform admin overreach | Separate platform roles; time-limited audited support access |
| One tenant outage affects all | Per-tenant health isolation, circuit breaking, independent restore |
| Incorrect financial precision | NUMERIC types, immutable journals, accounting integrity tests |
| Disturbing other apps on the VPS | Separate compose project/network/volumes, loopback-only port, new Nginx site file only, `nginx -t` before every reload, backup + rollback steps |
| GPS spoofing / false presence | Accuracy thresholds, suspicious-pattern flags, management review, live vs synced flags |

---

## 21. FUTURE EXPANSION (architecture must allow without restructuring)
Advanced payroll, full leave management, vehicle & fuel, asset management, preventive maintenance contracts, customer self-service portal, supplier portal, WhatsApp/SMS notifications, electronic payments, advanced project costing, recurring expense automation, BI dashboards, multi-company inside a tenant, customer support ticketing, dedicated DB servers for large tenants, custom tenant domains.

---

## 22. FINAL DELIVERABLES & DEFINITION OF DONE

Deliverables: complete source code; platform + tenant PostgreSQL schemas; migrations; backend API; management web app; finance web app; employee PWA; platform admin; authentication & permissions; invoice/report/payslip templates (fr/en); accounting engine; GPS & geofencing; automated backup/restore scripts; Docker Compose; `.env.example`; host Nginx site template; OpenAPI docs; installation guide; administrator manual; employee user manual; testing documentation; production deployment guide.

Definition of done:
- Fresh environment deploys from documented configuration with no manual DB edits.
- Platform admin creates tenants from the UI; each gets its own DB, role, schema and admin membership.
- Users access only tenants where they hold active membership; all business queries use the verified tenant client.
- All tests in Section 18 pass, including cross-tenant negative tests, suspension and DB-failure isolation.
- Secrets, backups, logs and support access follow this document.
- Deployed on the VPS behind host Nginx at `https://sbg.nexusrajan.com` without changes to any other site.

**Ownership:** the business owner retains ownership and administrative control of source code, production databases, hosting accounts, domain configuration and backup data.

*END OF MASTER SPECIFICATION*
