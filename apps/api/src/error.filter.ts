import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { AppRequest } from './types';

// Consistent error shape; never leaks SQL, stack traces or connection details (spec §13).
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private log = new Logger('Error');

  catch(e: any, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<AppRequest>();
    const res = host.switchToHttp().getResponse<Response>();
    const correlationId = req.correlationId;
    const send = (status: number, code: string, message: string, details?: unknown) =>
      res.status(status).json({ error: { code, message, details, correlationId } });

    if (e instanceof HttpException) {
      const status = e.getStatus();
      const r = e.getResponse() as any;
      const body = typeof r === 'string' ? { message: r } : r;
      const message = Array.isArray(body.message) ? body.message.join('; ') : body.message;
      return send(status, body.code ?? HttpStatus[status] ?? 'ERROR', message ?? 'Error', body.details);
    }
    if (e?.code === 'P2002') return send(409, 'CONFLICT', 'A record with this value already exists');
    if (e?.code === 'P2003') return send(400, 'INVALID_REFERENCE', 'A referenced record does not exist or is still in use');
    if (e?.code === 'P2023') return send(400, 'INVALID_INPUT', 'Invalid identifier');
    if (e?.code === 'P2025') return send(404, 'NOT_FOUND', 'Not found');
    // Database integrity triggers (immutable ledgers, balanced entries, non-negative stock).
    const msg = String(e?.message ?? '');
    if (msg.includes('cannot post to a group account')) {
      return send(409, 'GROUP_ACCOUNT', 'A group account only totals its children. Choose one of its sub-accounts.');
    }
    if (/immutable|unbalanced|cannot be deleted|stock_balances_non_negative/.test(msg)) {
      this.log.warn(`${correlationId} integrity rule: ${msg.slice(-200)}`);
      return send(409, 'INTEGRITY_VIOLATION', 'This change would break an accounting or stock integrity rule');
    }
    if (e?.name === 'PrismaClientInitializationError' || ['P1001', 'P1017', 'P2024'].includes(e?.code)) {
      this.log.warn(`${correlationId} database unavailable: ${e?.code ?? e?.name}`);
      return send(503, 'SERVICE_UNAVAILABLE', 'Service temporarily unavailable');
    }
    this.log.error(`${correlationId} ${e?.name ?? 'Error'} ${e?.code ?? ''}: ${String(e?.message ?? e).slice(0, 500)}`);
    return send(500, 'INTERNAL_ERROR', 'Internal error');
  }
}
