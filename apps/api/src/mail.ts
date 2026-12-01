import { Body, Controller, Logger, Post, Req, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import puppeteer, { type Browser } from 'puppeteer-core';
import { z } from 'zod';
import { AuthGuard, SESSION_COOKIE } from './auth';
import { config } from './config';
import { randomToken, sha256 } from './crypto';
import { audit, bad, db, need, uid } from './erp-core';
import { clientIp, PlatformDb } from './platform-db';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

/** Sends mail through the configured SMTP server. Disabled (and says so) when SMTP is not set. */
export class MailService {
  private tx: Transporter | null = null;
  private transport() {
    if (!config.smtp) throw new ServiceUnavailableException({ code: 'EMAIL_NOT_CONFIGURED', message: 'Email sending is not set up. An administrator must configure SMTP.' });
    this.tx ??= nodemailer.createTransport({
      host: config.smtp.host, port: config.smtp.port, secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });
    return this.tx;
  }
  async send(msg: { to: string; cc?: string[]; subject: string; text: string; attachments: { filename: string; content: Buffer }[] }) {
    await this.transport().sendMail({ from: config.mailFrom, ...msg });
  }
}

/** Renders a tenant print page to a PDF using headless Chromium, authenticated as the requesting user. */
export class PdfService {
  private log = new Logger('Pdf');
  private browserP: Promise<Browser> | null = null;
  private browser() {
    this.browserP ??= puppeteer.launch({
      executablePath: config.chromiumPath,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    }).catch((e) => { this.browserP = null; throw e; });
    return this.browserP;
  }

  /** Loads renderOrigin/<path> with the session cookie set, waits for the page to settle, returns the printed PDF. */
  async render(pathWithQuery: string, sessionToken: string): Promise<Buffer> {
    const browser = await this.browser();
    const page = await browser.newPage();
    try {
      const host = new URL(config.renderOrigin).hostname;
      await page.setCookie({ name: SESSION_COOKIE, value: sessionToken, domain: host, path: '/', httpOnly: true });
      await page.goto(`${config.renderOrigin}/${pathWithQuery}`, { waitUntil: 'networkidle2', timeout: 30_000 });
      await page.emulateMediaType('print');
      await new Promise((r) => setTimeout(r, 400)); // let fonts / final layout settle
      const pdf = await page.pdf({ format: 'A4', printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' } });
      return Buffer.from(pdf);
    } finally {
      await page.close().catch(() => {});
    }
  }
}

// Print routes that may be emailed, with the permission(s) the requester must hold for that document type.
const RENDERABLE: [RegExp, string[]][] = [
  [/^docs\/(invoices|quotations)\/[0-9a-f-]{36}$/, ['sales.read']],
  [/^docs\/purchases\/[0-9a-f-]{36}$/, ['purchasing.read']],
  [/^deliveries\/[0-9a-f-]{36}$/, ['inventory.read', 'sales.read']],
  [/^payments\/[0-9a-f-]{36}$/, ['payments.read']],
  [/^work-orders\/[0-9a-f-]{36}$/, ['workorders.read', 'visits.manage']],
  [/^statement$/, ['clients.read', 'accounting.read']],
  [/^payroll\/print$/, ['payroll.read']],
  [/^reports\/[a-z0-9-]+$/, ['reports.financial', 'reports.operational']],
];

const emails = (s: string) => s.split(/[,;]/).map((e) => e.trim()).filter(Boolean);
const EmailDoc = z.object({
  path: z.string().min(1).max(400),
  to: z.string().max(320).refine((v) => z.string().email().safeParse(v.trim()).success, 'Invalid recipient email'),
  cc: z.string().max(2000).optional(),
  subject: z.string().trim().min(1).max(300),
  message: z.string().max(5000).optional(),
  filename: z.string().trim().min(1).max(120).default('document.pdf'),
}).strict();

@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class MailController {
  constructor(private pdb: PlatformDb, private mail: MailService, private pdf: PdfService) {}

  /** Email any printable document to a recipient as a PDF attachment, rendered exactly as it prints. */
  @Post('documents/email')
  async emailDocument(@Req() req: AppRequest, @Body() body: unknown) {
    const b = parse(EmailDoc, body);
    const [route, query = ''] = b.path.replace(/^\/+/, '').split('?');
    const match = RENDERABLE.find(([re]) => re.test(route));
    if (!match || /\.\.|\\|\/\//.test(route) || (query && !/^[\w=&%.,:+-]*$/.test(query))) throw bad('BAD_DOCUMENT', 'This document cannot be emailed');
    need(req, ...match[1]); // the requester must be allowed to read this document type
    const cc = b.cc ? emails(b.cc) : undefined;
    if (cc?.some((e) => !z.string().email().safeParse(e).success)) throw bad('BAD_CC', 'A CC address is invalid');

    // A short-lived session lets Chromium load the page as this user, then is revoked immediately after.
    const token = randomToken();
    const session = await this.pdb.userSession.create({
      data: { userId: uid(req), sessionHash: sha256(token), ip: clientIp(req), userAgent: 'sbg-pdf', expiresAt: new Date(Date.now() + 120_000) },
    });
    try {
      const filename = b.filename.endsWith('.pdf') ? b.filename : `${b.filename}.pdf`;
      const pdf = await this.pdf.render(`${req.tenant!.slug}/${route}${query ? `?${query}` : ''}`, token);
      await this.mail.send({ to: b.to.trim(), cc, subject: b.subject, text: b.message || b.subject, attachments: [{ filename, content: pdf }] });
      await audit(db(req), req, 'DOCUMENT_EMAIL', 'document', undefined, undefined, { path: b.path, to: b.to, cc, filename });
      return { ok: true };
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      new Logger('Mail').error(`email failed for ${route}: ${String((e as any)?.message).slice(0, 300)}`);
      throw bad('EMAIL_FAILED', 'Could not generate or send the document. Check the recipient and try again.');
    } finally {
      await this.pdb.userSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } }).catch(() => {});
    }
  }
}
