import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client as PgClient } from 'pg';
import { PrismaClient as TenantClient } from '../generated/tenant';
import { hashPassword, normalizeEmail } from './auth';
import { config } from './config';
import { decrypt, encrypt, randomToken, sha256 } from './crypto';
import { defaultBrackets } from './payroll';
import { PERMISSIONS, SYSTEM_ROLES } from './permissions';
import { PlatformDb } from './platform-db';
import { tenantDbUrl, TenantDbManager } from './tenant-db';

const exec = promisify(execFile);
const API_ROOT = join(__dirname, '..');
const TENANT_SCHEMA = join(API_ROOT, 'prisma/tenant/schema.prisma');
export const TENANT_SCHEMA_VERSION = readdirSync(join(API_ROOT, 'prisma/tenant/migrations'), { withFileTypes: true })
  .filter((d) => d.isDirectory()).map((d) => d.name).sort().at(-1)!;

// Default chart of accounts (SYSCOHADA-style numbering). systemKey = accounts the posting engine uses.
const ACCOUNTS: [code: string, name: string, type: string, systemKey: string | null, flags?: { isBank?: boolean; isCash?: boolean }][] = [
  ['101000', 'Capital', 'EQUITY', null],
  ['119000', 'Opening balance equity / Report à nouveau', 'EQUITY', 'OPENING_EQUITY'],
  ['244000', 'Equipment / Matériel', 'ASSET', null],
  ['311000', 'Inventory / Stock de marchandises', 'ASSET', 'INVENTORY'],
  ['401000', 'Suppliers / Fournisseurs', 'LIABILITY', 'AP'],
  ['411000', 'Customers / Clients', 'ASSET', 'AR'],
  ['425000', 'Staff advances / Avances au personnel', 'ASSET', 'STAFF_ADVANCES'],
  ['422000', 'Salaries payable / Rémunérations dues', 'LIABILITY', 'SALARY_PAYABLE'],
  ['431000', 'Payroll deductions payable / Retenues sur salaires', 'LIABILITY', 'PAYROLL_DEDUCTIONS'],
  ['443100', 'VAT collected / TVA collectée', 'LIABILITY', 'VAT_OUT'],
  ['445100', 'VAT deductible / TVA déductible', 'ASSET', 'VAT_IN'],
  ['521000', 'Bank — main account / Banque principale', 'ASSET', null, { isBank: true }],
  ['571000', 'Cash / Caisse', 'ASSET', null, { isCash: true }],
  ['601000', 'Cost of goods sold / Achats de marchandises vendues', 'EXPENSE', 'COGS'],
  ['604000', 'Purchases — services & supplies / Achats services et fournitures', 'EXPENSE', 'PURCHASE_EXP'],
  ['603000', 'Inventory adjustments / Variation et ajustements de stock', 'EXPENSE', 'STOCK_ADJ'],
  ['622000', 'Rent / Loyers', 'EXPENSE', null],
  ['631000', 'Bank charges / Frais bancaires', 'EXPENSE', 'BANK_CHARGES'],
  ['624000', 'Transport & fuel / Transport et carburant', 'EXPENSE', null],
  ['628000', 'Telecom & internet / Télécommunications', 'EXPENSE', null],
  ['661000', 'Salaries / Rémunérations du personnel', 'EXPENSE', 'SALARY_EXP'],
  ['676000', 'Exchange losses / Pertes de change', 'EXPENSE', 'FX_LOSS'],
  ['701000', 'Sales of goods / Ventes de marchandises', 'INCOME', 'SALES_GOODS'],
  ['706000', 'Services rendered / Prestations de services', 'INCOME', 'SALES_SERVICES'],
  ['776000', 'Exchange gains / Gains de change', 'INCOME', 'FX_GAIN'],
];
const CURRENCIES: [string, string, number][] = [
  ['DJF', 'Franc djiboutien', 0], ['USD', 'US Dollar', 2], ['EUR', 'Euro', 2], ['INR', 'Indian Rupee', 2], ['AED', 'UAE Dirham', 2],
  ['GBP', 'Pound Sterling', 2], ['SAR', 'Saudi Riyal', 2], ['ETB', 'Ethiopian Birr', 2], ['CNY', 'Chinese Yuan', 2],
];
const SERIES: [string, string][] = [
  ['JE', 'JE-'], ['INV', 'FAC-'], ['QUO', 'DEV-'], ['PUR', 'ACH-'], ['DN', 'BL-'], ['RCT', 'REC-'], ['PAY', 'PAI-'], ['EXP', 'DEP-'],
  ['TRF', 'VIR-'], ['WO', 'OI-'], ['VIS', 'VIS-'], ['TRIP', 'SOR-'],
];

export interface ProvisionInput {
  name: string; slug: string; adminEmail: string; defaultLocale: string; timezone: string; baseCurrency: string;
}
export interface ProvisionResult {
  tenantId: string; slug: string; status: 'ACTIVE' | 'FAILED'; invitationUrl?: string; errorCode?: string;
}

const fail = (code: string) => Object.assign(new Error(code), { code });

/**
 * Idempotent tenant provisioning (spec §6). Every step can be re-run safely; retry resumes a FAILED tenant.
 * shortcut: runs inside the API request instead of a BullMQ worker; move to a durable queue when tenants are created at volume.
 */
@Injectable()
export class ProvisioningService {
  private log = new Logger('Provisioning');

  constructor(private db: PlatformDb, private tenants: TenantDbManager) {}

  async create(input: ProvisionInput, actorId: string): Promise<ProvisionResult> {
    let tenant = await this.db.tenant.findUnique({ where: { slug: input.slug } });
    if (tenant && !['PROVISIONING', 'FAILED'].includes(tenant.status)) {
      throw new ConflictException({ code: 'SLUG_TAKEN', message: 'This slug is already in use' });
    }
    tenant ??= await this.db.tenant.create({
      data: { name: input.name, slug: input.slug, status: 'PROVISIONING', defaultLocale: input.defaultLocale, timezone: input.timezone },
    });
    const job = await this.db.tenantProvisioningJob.create({
      data: { tenantId: tenant.id, status: 'RUNNING', step: 'START', inputJson: { ...input, actorId } },
    });
    return this.run(tenant.id, job.id, input, actorId);
  }

  async retry(tenantId: string): Promise<ProvisionResult> {
    const tenant = await this.db.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    if (!['PROVISIONING', 'FAILED'].includes(tenant.status)) {
      throw new ConflictException({ code: 'NOT_RETRYABLE', message: 'Tenant is not in a failed state' });
    }
    const job = await this.db.tenantProvisioningJob.findFirst({ where: { tenantId }, orderBy: { createdAt: 'desc' } });
    if (!job) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    const { actorId, ...input } = job.inputJson as unknown as ProvisionInput & { actorId: string };
    await this.db.tenantProvisioningJob.update({ where: { id: job.id }, data: { status: 'RUNNING', errorCode: null } });
    return this.run(tenantId, job.id, input, actorId);
  }

  /** Applies pending tenant migrations to one database (used by provisioning and the tenants:migrate CLI). */
  async migrate(dbName: string) {
    const url = `postgresql://sbg_migrator:${encodeURIComponent(config.migratorPassword)}@${config.tenantDbHost}:${config.tenantDbPort}/${dbName}`;
    try {
      await exec(join(API_ROOT, 'node_modules/.bin/prisma'), ['migrate', 'deploy', '--schema', TENANT_SCHEMA], {
        env: { ...process.env, TENANT_DATABASE_URL: url }, timeout: 120_000,
      });
    } catch (e: any) {
      this.log.error(`migration failed for ${dbName}: ${String(e?.stderr ?? e?.message).split(config.migratorPassword).join('***').slice(0, 1000)}`);
      throw fail('MIGRATION_FAILED');
    }
  }

  private async run(tenantId: string, jobId: string, input: ProvisionInput, actorId: string): Promise<ProvisionResult> {
    const step = async <T>(name: string, fn: () => Promise<T>) => {
      await this.db.tenantProvisioningJob.update({ where: { id: jobId }, data: { step: name, attempts: { increment: 1 } } });
      return fn();
    };
    try {
      const short = tenantId.replace(/-/g, '').slice(0, 12);
      const td = (await this.db.tenantDatabase.findUnique({ where: { tenantId } })) ??
        (await this.db.tenantDatabase.create({
          data: {
            tenantId, host: config.tenantDbHost, port: config.tenantDbPort, databaseName: `sbg_tenant_${short}`,
            username: `sbg_app_${short}`, secretRef: encrypt(randomBytes(24).toString('hex'), config.encryptionKey),
          },
        }));
      const password = decrypt(td.secretRef, config.encryptionKey);

      await step('CREATE_DATABASE', () => this.createRoleAndDatabase(td.username, password, td.databaseName));
      await step('MIGRATE', () => this.migrate(td.databaseName));
      await step('GRANT_PRIVILEGES', () => this.grantPrivileges(td.databaseName, td.username));

      const client = new TenantClient({ datasourceUrl: tenantDbUrl(td, password) }); // connects as the restricted app role
      try {
        await step('SEED', () => this.seed(client, input));
        const invitationUrl = await step('ADMIN', () => this.ensureAdmin(client, tenantId, input.adminEmail, actorId));
        await step('VERIFY', async () => {
          if ((await client.role.count()) === 0 || (await client.companyProfile.count()) !== 1) throw fail('VERIFY_FAILED');
        });
        await this.db.$transaction([
          this.db.tenantDatabase.update({ where: { tenantId }, data: { status: 'READY', schemaVersion: TENANT_SCHEMA_VERSION } }),
          this.db.tenant.update({ where: { id: tenantId }, data: { status: 'ACTIVE', activatedAt: new Date() } }),
          this.db.tenantProvisioningJob.update({ where: { id: jobId }, data: { status: 'SUCCEEDED', step: 'DONE', errorCode: null } }),
        ]);
        this.tenants.invalidate(tenantId);
        return { tenantId, slug: input.slug, status: 'ACTIVE', invitationUrl };
      } finally {
        await client.$disconnect();
      }
    } catch (e: any) {
      const errorCode = String(e?.code ?? e?.name ?? 'UNKNOWN').slice(0, 60);
      this.log.error(`tenant ${tenantId} provisioning failed: ${errorCode}`);
      await this.db.tenantProvisioningJob.update({ where: { id: jobId }, data: { status: 'FAILED', errorCode } });
      await this.db.tenant.update({ where: { id: tenantId }, data: { status: 'FAILED' } });
      return { tenantId, slug: input.slug, status: 'FAILED', errorCode };
    }
  }

  private async createRoleAndDatabase(role: string, password: string, dbName: string) {
    const c = new PgClient({ connectionString: config.provisionerUrl });
    await c.connect();
    try {
      const r = c.escapeIdentifier(role);
      const pw = c.escapeLiteral(password);
      const exists = (await c.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])).rowCount;
      await c.query(exists
        ? `ALTER ROLE ${r} PASSWORD ${pw}`
        : `CREATE ROLE ${r} LOGIN PASSWORD ${pw} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
      if (!(await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName])).rowCount) {
        await c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)} OWNER sbg_migrator`);
      }
    } finally {
      await c.end();
    }
  }

  /** Upgrade path for an existing tenant: migrate, re-grant, re-seed (all idempotent). Used by the CLI. */
  async upgrade(tenantId: string) {
    const td = await this.db.tenantDatabase.findUniqueOrThrow({ where: { tenantId } });
    const tenant = await this.db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    await this.migrate(td.databaseName);
    await this.grantPrivileges(td.databaseName, td.username);
    const client = new TenantClient({ datasourceUrl: tenantDbUrl(td, decrypt(td.secretRef, config.encryptionKey)) });
    try {
      const company = await client.companyProfile.findFirst();
      await this.seed(client, {
        name: tenant.name, slug: tenant.slug, adminEmail: '', defaultLocale: tenant.defaultLocale, timezone: tenant.timezone,
        baseCurrency: company?.baseCurrency ?? 'DJF',
      });
    } finally {
      await client.$disconnect();
    }
  }

  private async grantPrivileges(dbName: string, role: string) {
    const c = new PgClient({
      host: config.tenantDbHost, port: config.tenantDbPort, user: 'sbg_migrator', password: config.migratorPassword, database: dbName,
    });
    await c.connect();
    try {
      const r = c.escapeIdentifier(role);
      const d = c.escapeIdentifier(dbName);
      for (const sql of [
        `REVOKE ALL ON DATABASE ${d} FROM PUBLIC`, // other tenants' roles cannot connect
        `GRANT CONNECT ON DATABASE ${d} TO ${r}`,
        `REVOKE ALL ON SCHEMA public FROM PUBLIC`,
        `GRANT USAGE ON SCHEMA public TO ${r}`,
        `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${r}`,
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${r}`,
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${r}`,
        `REVOKE ALL ON TABLE _prisma_migrations FROM ${r}`,
      ]) await c.query(sql);
    } finally {
      await c.end();
    }
  }

  private async seed(client: TenantClient, input: ProvisionInput) {
    if ((await client.companyProfile.count()) === 0) {
      await client.companyProfile.create({
        data: {
          legalName: input.name, displayName: input.name, baseCurrency: input.baseCurrency,
          defaultLocale: input.defaultLocale, timezone: input.timezone,
        },
      });
    }
    await client.permission.createMany({ data: PERMISSIONS.map((code) => ({ code })), skipDuplicates: true });
    const perms = await client.permission.findMany();
    for (const [code, r] of Object.entries(SYSTEM_ROLES)) {
      const role = await client.role.upsert({ where: { code }, update: {}, create: { code, name: r.name, isSystemRole: true } });
      // The owner always holds the whole catalogue (including permissions from older versions).
      // Notes are a baseline everyone gets, so the feature stays open unless an admin removes the permission.
      const baseline = new Set(['notes.read', 'notes.write']);
      const wanted = code === 'TENANT_OWNER' ? perms : perms.filter((p) => r.perms.includes(p.code) || baseline.has(p.code));
      await client.rolePermission.createMany({ data: wanted.map((p) => ({ roleId: role.id, permissionId: p.id })), skipDuplicates: true });
    }
    await client.currency.createMany({ data: CURRENCIES.map(([code, name, decimals]) => ({ code, name, decimals })), skipDuplicates: true });
    if (!CURRENCIES.some(([c]) => c === input.baseCurrency)) {
      await client.currency.createMany({ data: [{ code: input.baseCurrency, name: input.baseCurrency }], skipDuplicates: true });
    }
    await client.numberingSeries.createMany({ data: SERIES.map(([code, prefix]) => ({ code, prefix, pattern: `${prefix}{#####}` })), skipDuplicates: true });
    for (const [code, name, accountType, systemKey, flags] of ACCOUNTS) {
      const existing = await client.account.findFirst({ where: { OR: [{ code }, ...(systemKey ? [{ systemKey }] : [])] } });
      if (!existing) await client.account.create({ data: { code, name, accountType, systemKey, ...flags } });
    }
    // Every branch belongs to a company (legal entity); seed a default one from the profile.
    const company = (await client.legalEntity.findFirst({ where: { deletedAt: null } }))
      ?? (await client.legalEntity.create({ data: { code: 'MAIN', name: input.name } }));
    if ((await client.branch.count()) === 0) await client.branch.create({ data: { code: 'HQ', name: 'Head office / Siège', legalEntityId: company.id } });
    if ((await client.paymentMethod.count()) === 0) {
      const acc = async (code: string) => (await client.account.findFirst({ where: { code }, select: { id: true } }))?.id ?? null;
      const cash = await acc('571000'); const bank = await acc('521000');
      await client.paymentMethod.createMany({
        data: [
          { code: 'CASH', name: 'Cash / Espèces', accountId: cash }, { code: 'CHEQUE', name: 'Cheque / Chèque', accountId: bank },
          { code: 'TRANSFER', name: 'Bank transfer / Virement', accountId: bank }, { code: 'WAAFI', name: 'Waafi', accountId: null },
          { code: 'DMONEY', name: 'D-Money', accountId: null },
        ],
      });
    }
    if ((await client.itsBracket.count()) === 0) await client.itsBracket.createMany({ data: defaultBrackets() });
    if ((await client.leaveType.count()) === 0) {
      await client.leaveType.createMany({
        data: [
          { code: 'ANNUAL', name: 'Annual leave / Congé annuel', annualDays: 30, tracksBalance: true, paid: true },
          { code: 'SICK', name: 'Sick leave / Congé maladie', paid: true },
          { code: 'MATERNITY', name: 'Maternity leave / Congé maternité', paid: true },
          { code: 'UNPAID', name: 'Unpaid leave / Congé sans solde', paid: false },
          { code: 'OTHER', name: 'Special leave / Congé exceptionnel', paid: true },
        ],
      });
    }
    if ((await client.warehouse.count()) === 0) await client.warehouse.create({ data: { code: 'MAIN', name: 'Main warehouse / Dépôt principal' } });
  }

  private async ensureAdmin(client: TenantClient, tenantId: string, email: string, actorId: string) {
    const emailNormalized = normalizeEmail(email);
    const user = await this.db.user.upsert({
      where: { emailNormalized },
      update: {},
      create: { email: email.trim(), emailNormalized, passwordHash: await hashPassword(randomToken()), status: 'INVITED' },
    });
    const active = user.status === 'ACTIVE';
    await this.db.userMembership.upsert({
      where: { userId_tenantId: { userId: user.id, tenantId } },
      update: {},
      create: { userId: user.id, tenantId, status: active ? 'ACTIVE' : 'PENDING', invitedBy: actorId, joinedAt: active ? new Date() : null },
    });
    await client.tenantUser.upsert({ where: { globalUserId: user.id }, update: {}, create: { globalUserId: user.id, email: user.email } });
    const owner = await client.role.findUniqueOrThrow({ where: { code: 'TENANT_OWNER' } });
    await client.userRole.createMany({ data: [{ userId: user.id, roleId: owner.id }], skipDuplicates: true });
    if (active) return undefined;

    // shortcut: no SMTP yet, so the one-time invitation link is returned to the platform admin; email it once SMTP is configured.
    const token = randomToken();
    await this.db.tenantInvitation.create({
      data: { tenantId, email: user.email ?? email.trim(), tokenHash: sha256(token), invitedBy: actorId, expiresAt: new Date(Date.now() + 7 * 86_400_000) },
    });
    return `${config.publicUrl}/invite#${token}`;
  }
}
