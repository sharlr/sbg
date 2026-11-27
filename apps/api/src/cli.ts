// Usage (inside the api container): node dist/cli.js tenants:migrate [slug]
// Applies pending tenant migrations to one tenant (canary) or all ACTIVE/SUSPENDED tenants (spec §5).
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { PlatformDb } from './platform-db';
import { ProvisioningService, TENANT_SCHEMA_VERSION } from './provisioning';

async function main() {
  const [cmd, slug] = process.argv.slice(2);
  if (cmd !== 'tenants:migrate') throw new Error('Unknown command. Usage: tenants:migrate [slug]');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  const db = app.get(PlatformDb);
  const prov = app.get(ProvisioningService);
  const log = new Logger('cli');
  const tenants = await db.tenant.findMany({
    where: { status: { in: ['ACTIVE', 'SUSPENDED'] }, ...(slug && { slug }) },
    include: { database: true },
  });
  let failed = 0;
  for (const t of tenants) {
    if (!t.database) continue;
    try {
      await prov.upgrade(t.id);
      await db.tenantDatabase.update({
        where: { tenantId: t.id }, data: { schemaVersion: TENANT_SCHEMA_VERSION, configVersion: { increment: 1 } },
      });
      log.log(`${t.slug}: migrated to ${TENANT_SCHEMA_VERSION}`);
    } catch {
      failed++;
      log.error(`${t.slug}: migration failed`);
    }
  }
  await app.close();
  process.exit(failed ? 1 : 0);
}

void main();
