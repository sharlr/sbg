# Super Business Gestion (SBG)

Multi-tenant business management ERP: one shared app, one PostgreSQL database per tenant. Full specification: [SBG_MASTER_SPEC.md](SBG_MASTER_SPEC.md).

## What's in it

| Area | Included |
|---|---|
| Platform | Tenant provisioning (own DB + restricted DB role per tenant), suspend/reactivate, invitations, platform audit |
| Security | Argon2id, HttpOnly sessions, idle/absolute timeout, lockout, CSRF origin check, RBAC with 36 permissions and 12 seeded roles, field-level restriction (salaries, purchase prices), audit log |
| CRM | Clients, multiple GPS sites with geofences, contacts, support contracts, **client 360° history** |
| HR | Employees (optional login link), departments, positions, leave requests |
| Attendance | GPS punch in/out/breaks, server vs device time, live vs synced, suspicious-location flags, daily hours, late arrivals and overtime |
| Field service | Work orders and assignment, visit check-in/out with geofence check (explanation required outside the site), materials installed, client signature, manager approval (approved records are final), OSM map |
| Inventory | Items/services, warehouses, stock ledger, moving weighted average cost, adjustments, transfers, deliveries (COGS), **delivered vs installed vs remaining** per client |
| Purchasing | Supplier bills (receive stock + payable), supplier payments, cancellation with reversal |
| Sales | Quotations → invoice, invoice approval workflow, recurring contract invoices (one per contract per period), customer receipts with allocation, PDF via print |
| Accounting | Double-entry engine, default chart of accounts, immutable posted journals (DB triggers), balance check at commit, reversals, period lock, multi-currency with historical rates and realized FX gain/loss, bank/cash, transfers, expenses with approval, manual and opening entries |
| Payroll | Monthly runs, allowances/deductions, posting, salary payment, printable payslips |
| Reports | P&L, balance sheet, trial balance, general ledger / bank book / cash book, cash flow, AR/AP aging, customer/supplier ledgers, VAT, COGS, gross profit, client profitability (estimated), employee, visit, supplier, inventory valuation. All have date filters, CSV export, print, and drill-down |
| UI | FR/EN switch, sidebar filtered by permission, responsive, installable PWA (offline punch queue), dark mode follows the system |

## Run locally (Docker Desktop)

```bash
node infrastructure/scripts/gen-env.mjs   # first time only: writes .env with random secrets
docker compose up -d --build
```

Open http://localhost:18080 and sign in with `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` from `.env`. Create a tenant, then open the one-time invitation link it shows.

**Getting started in a new tenant:**
1. Users → invite staff with roles.
2. Employees → create each employee and link their login.
3. Clients → add sites with GPS coordinates.
4. Items → add products and services.
5. Chart of accounts → add your real bank accounts (for example BCI, CAC).
6. Journal entries → post opening balances.

## Tests

```bash
docker compose up -d
node --test --test-concurrency=1 tests/erp.test.mjs tests/isolation.test.mjs   # 30 acceptance tests (spec §18)
```

Unit tests for the accounting engine (`apps/api/src/*.test.ts`) run during the API image build.

## Operations

```bash
docker compose exec api node dist/cli.js tenants:migrate [slug]   # upgrade tenants after a release (one slug = canary)
docker compose down        # stop (data kept in volume sbg_pg_data)
docker compose down -v     # stop AND delete all data
```

## Security controls

| Checklist item | How it's handled |
|---|---|
| Secrets / env vars | Secrets live only in `.env` (gitignored, excluded from Docker images). The API refuses to start with a weak bootstrap password, a bad `ENCRYPTION_KEY`, or plain http in production. Tenant DB passwords are AES-256-GCM encrypted. |
| Authentication | Argon2id hashing, HttpOnly + SameSite sessions (Secure on https), idle/absolute timeouts, lockout after 5 failures, instant revocation on logout. |
| Authorization | Every API route checks tenant membership and permissions. Platform routes need the platform role. Salary and cost fields are filtered per permission. You can only grant roles whose permissions you hold. |
| Rate limiting | Nginx per IP: login and invitation 10/min (burst 30), API 20/s (burst 60). JSON 429 responses. Per-account lockout as well. |
| XSS / injection | React escaping, strict CSP, zod validation that rejects unknown fields, parameterized SQL only, size-limited signature images (PNG data URLs only). |
| CORS / CSRF | Same-origin only (no CORS headers). State-changing requests must carry our Origin. |
| Headers | CSP, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, COOP. HSTS is set by the host Nginx. No version banners. |
| Exposed files | Dotfiles and source maps return 404. No production source maps. |
| Database | Not published to the host. Per-tenant least-privilege roles. No superuser at runtime. Posted ledgers are immutable via triggers. |
| Invitation links | The token is in the URL fragment (`/invite#…`), so it never reaches server logs. |
| Dependencies | `npm audit`: zod upgraded and postcss patched via override. Remaining: Prisma CLI tooling (build/migrate time only, fix requires Prisma 7). |
| Secret scan | gitleaks scan: findings only in the gitignored `.env`. This folder is not a git repository yet, so there is no history to scan. |

Test suites: `node --test --test-concurrency=1 tests/erp.test.mjs tests/isolation.test.mjs tests/security.test.mjs` (run security last; it trips the login rate limit for a minute).

## Known simplifications (next iterations)

- **Not built yet:** email/SMTP (invitation links are shown on screen), MFA, password reset, photo uploads and object storage, background job queue, backup scripts and PITR, Excel export (CSV is provided).
- **Simpler than the spec:** server-side PDF (browser print-to-PDF is used instead), FIFO, serial/batch tracking, period-end FX revaluation, purchase orders and partial receipts (a supplier bill receives stock directly), credit notes (cancellation reverses the full invoice), bank reconciliation screen.
- **Defaults:** late arrival means the first punch after 08:15, and overtime is time beyond 8 hours a day, until per-employee schedules exist. Payroll formulas are manual allowances and deductions.
- **Design choices:** quotations, invoices and supplier bills share one `documents` table. Delivered and installed material are separate records. The app is two standalone projects (`apps/api`, `apps/web`), not a pnpm monorepo.
