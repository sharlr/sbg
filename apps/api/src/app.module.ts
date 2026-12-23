import { Module } from '@nestjs/common';
import { BackupController, BackupService } from './backups';
import { AuthController, AuthGuard, AuthService, PlatformAdminGuard } from './auth';
import { BootstrapService, HealthController, PlatformController } from './controllers';
import { ClientItController } from './erp-clientit';
import { AdminController } from './erp-admin';
import { DocsController } from './erp-docs';
import { FieldController } from './erp-field';
import { FilesController } from './erp-files';
import { PlanningController } from './erp-planning';
import { PayrollController } from './erp-payroll';
import { FinanceController } from './erp-finance';
import { HrController } from './erp-hr';
import { ChatController } from './erp-chat';
import { ReportsController } from './erp-reports';
import { StockController } from './erp-stock';
import { MailController, MailService, PdfService } from './mail';
import { PlatformDb } from './platform-db';
import { ProvisioningService } from './provisioning';
import { PermissionGuard, TenantDbManager, TenantGuard } from './tenant-db';

@Module({
  controllers: [
    HealthController, AuthController, PlatformController,
    AdminController, FieldController, StockController, DocsController, FinanceController, ReportsController,
    FilesController, BackupController, PlanningController, PayrollController, ClientItController, MailController, HrController, ChatController,
  ],
  providers: [
    PlatformDb, AuthService, AuthGuard, PlatformAdminGuard, TenantDbManager, TenantGuard, PermissionGuard,
    ProvisioningService, BootstrapService, BackupService, MailService, PdfService,
  ],
})
export class AppModule {}
