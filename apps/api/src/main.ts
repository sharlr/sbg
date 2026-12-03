import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { AppModule } from './app.module';
import { config } from './config';
import { BootstrapService } from './controllers';
import { ErrorFilter } from './error.filter';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const UPLOAD_PATH = /^\/api\/v1\/t\/[a-z0-9-]+\/files\/[a-z]+\/[0-9a-f-]+$/;

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['log', 'warn', 'error'] });
  app.set('trust proxy', config.trustProxyHops);
  app.disable('x-powered-by');
  app.setGlobalPrefix('api/v1');
  app.use((req: any, res: any, next: () => void) => {
    req.correlationId = randomUUID();
    res.setHeader('x-correlation-id', req.correlationId);
    res.setHeader('cache-control', 'no-store');
    // Bodies stay at 1 MB (signatures, logos); only file uploads may reach 15 MB (10 MB file, base64-encoded).
    const len = Number(req.headers['content-length'] ?? 0);
    const limit = UPLOAD_PATH.test(req.path) && req.method === 'POST' ? 15 * 1024 * 1024 : 1024 * 1024;
    if (len > limit || (req.headers['transfer-encoding'] && !UPLOAD_PATH.test(req.path) && !SAFE_METHODS.has(req.method))) {
      return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request is too large', correlationId: req.correlationId } });
    }
    // CSRF: cookie-authenticated state changes must come from our own origin (spec §7.3).
    // Bearer-token requests (mobile apps) carry no ambient cookie, so they are not CSRF-prone and skip this.
    // Login is pre-auth: it establishes the session (SameSite=lax cookie) and can't ride an ambient cookie,
    // so it has no Origin to match from a non-browser client (mobile apps) and is exempt from this check.
    const bearer = (req.headers.authorization ?? '').startsWith('Bearer ');
    const bootstrap = req.method === 'POST' && /\/auth\/login$/.test(req.path);
    if (!bearer && !bootstrap && !SAFE_METHODS.has(req.method) && !config.allowedOrigins.has(req.headers.origin ?? '')) {
      return res.status(403).json({ error: { code: 'CSRF_REJECTED', message: 'Cross-site request rejected', correlationId: req.correlationId } });
    }
    next();
  });
  app.useBodyParser('json', { limit: '15mb' }); // hard ceiling; the per-route limit above is what applies
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  await app.get(BootstrapService).run();
  await app.listen(4000, '0.0.0.0');
}

void bootstrap();
