import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { isIP } from 'node:net';
import { Prisma, PrismaClient } from '../generated/platform';
import type { AppRequest } from './types';

@Injectable()
export class PlatformDb extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy() {
    await this.$disconnect();
  }

  audit(req: AppRequest | null, action: string, targetType?: string, targetId?: string, metadata?: Prisma.InputJsonValue) {
    return this.platformAuditLog.create({
      data: { actorUserId: req?.user?.id, action, targetType, targetId, metadataJson: metadata, ipAddress: clientIp(req) },
    });
  }
}

export const clientIp = (req: AppRequest | null) => (req?.ip && isIP(req.ip) ? req.ip : null);
