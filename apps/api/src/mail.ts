import { Body, Controller, Get, HttpCode, Logger, Patch, Post, Req, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import nodemailer from 'nodemailer';
import puppeteer, { type Browser } from 'puppeteer-core';
import { z } from 'zod';
import { AuthGuard, SESSION_COOKIE } from './auth';
import { config } from './config';
import { decrypt, encrypt, randomToken, sha256 } from './crypto';
import { audit, bad, db, need, uid } from './erp-core';
import { clientIp, PlatformDb } from './platform-db';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

interface SmtpConfig { host: string; port: number; secure: boolean; user?: string; pass?: string; mailFrom: string }

/** Sends mail through a given SMTP server. One transporter per send keeps config changes from going stale. */
export class MailService {
  async send(cfg: SmtpConfig, msg: { from: string; replyTo?: string; to: string; cc?: string[]; subject: string; text: string; attachments?: { filename: string; content: Buffer }[] }) {
    const tx = nodemailer.createTransport({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined });
    // From is the authenticated mailbox (strict providers reject any other sender); the user is in the name + Reply-To.
    await tx.sendMail(msg);
  }
}

/** Renders a tenant print page to a PDF using headless Chromium, authenticated as the requesting user. */
export class PdfService {
  private browserP: Promise<Browser> | null = null;
  private browser() {
    this.browserP ??= puppeteer.launch({ executablePath: config.chromiumPath, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] })
      .catch((e) => { this.browserP = null; throw e; });
    return this.browserP;
  }
  async render(pathWithQuery: string, sessionToken: string): Promise<Buffer> {
    const browser = await this.browser();
    const page = await browser.newPage();
    try {
      const host = new URL(config.renderOrigin).hostname;
      await page.setCookie({ name: SESSION_COOKIE, value: sessionToken, domain: host, path: '/', httpOnly: true });
      await page.goto(`${config.renderOrigin}/${pathWithQuery}`, { waitUntil: 'networkidle2', timeout: 30_000 });
      await page.emulateMediaType('print');
      await new Promise((r) => setTimeout(r, 400));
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
const isEmail = (v: string) => z.string().email().safeParse(v.trim()).success;

const EmailDoc = z.object({
  path: z.string().min(1).max(400),
  to: z.string().max(320).refine(isEmail, 'Invalid recipient email'),
  cc: z.string().max(2000).optional(),
  subject: z.string().trim().min(1).max(300),
  message: z.string().max(5000).optional(),
  filename: z.string().trim().min(1).max(120).default('document.pdf'),
}).strict();

const SmtpInput = z.object({
  smtpHost: z.string().trim().max(255).nullable().optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpSecure: z.boolean().optional(),
  smtpUser: z.string().trim().max(320).nullable().optional(),
  smtpPassword: z.string().max(500).optional(), // write-only; omit or empty to keep the stored one
  mailFrom: z.string().trim().max(320).nullable().optional(),
}).strict();

@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class MailController {
  constructor(private pdb: PlatformDb, private mail: MailService, private pdf: PdfService) {}

  /** The effective SMTP config: the tenant's saved settings if present, otherwise the server-wide env settings. */
  private async resolveSmtp(req: AppRequest): Promise<SmtpConfig | null> {
    const s = await db(req).emailSettings.findFirst();
    if (s?.smtpHost) {
      return { host: s.smtpHost, port: s.smtpPort, secure: s.smtpSecure, user: s.smtpUser ?? undefined,
        pass: s.smtpPassEnc ? decrypt(s.smtpPassEnc, config.encryptionKey) : undefined, mailFrom: s.mailFrom || s.smtpUser || config.mailFrom };
    }
    if (config.smtp) return { ...config.smtp, mailFrom: config.mailFrom };
    return null;
  }

  // ───────── SMTP settings ─────────

  /**
   * The From/Reply-To for an outgoing mail. The From ADDRESS must be the authenticated mailbox
   * (strict providers like Office 365/Gmail reject anything else), so the sending user is shown by
   * NAME and reachable via Reply-To, not by putting their personal address in From.
   */
  private async sender(req: AppRequest, smtp: SmtpConfig) {
    const u = await this.pdb.user.findUnique({ where: { id: uid(req) }, select: { displayName: true, email: true } });
    const name = (u?.displayName || u?.email || 'SBG').replace(/["\\\r\n<>]/g, ' ').trim();
    const mailbox = smtp.mailFrom.replace(/^.*</, '').replace(/>.*$/, '').trim(); // bare address
    return { from: `"${name}" <${mailbox}>`, replyTo: u?.email || undefined, mailbox };
  }

  @Get('settings/email')
  async getEmail(@Req() req: AppRequest) {
    need(req, 'settings.manage');
    const s = await db(req).emailSettings.findFirst();
    return {
      smtpHost: s?.smtpHost ?? null, smtpPort: s?.smtpPort ?? 587, smtpSecure: s?.smtpSecure ?? false,
      smtpUser: s?.smtpUser ?? null, mailFrom: s?.mailFrom ?? null, passwordSet: !!s?.smtpPassEnc,
      envFallback: !!config.smtp, // the server also has env SMTP that applies until this is set
    };
  }

  @Patch('settings/email')
  async setEmail(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'settings.manage');
    const b = parse(SmtpInput, body);
    if (b.mailFrom && !isEmail(b.mailFrom.replace(/^.*</, '').replace(/>.*$/, ''))) throw bad('BAD_FROM', 'The "from" address is not a valid email');
    const data: Record<string, unknown> = { updatedBy: uid(req) };
    if (b.smtpHost !== undefined) data.smtpHost = b.smtpHost || null;
    if (b.smtpPort !== undefined) data.smtpPort = b.smtpPort;
    if (b.smtpSecure !== undefined) data.smtpSecure = b.smtpSecure;
    if (b.smtpUser !== undefined) data.smtpUser = b.smtpUser || null;
    if (b.mailFrom !== undefined) data.mailFrom = b.mailFrom || null;
    if (b.smtpPassword) data.smtpPassEnc = encrypt(b.smtpPassword, config.encryptionKey); // only when a new one is given
    const existing = await db(req).emailSettings.findFirst();
    const row = existing
      ? await db(req).emailSettings.update({ where: { id: existing.id }, data })
      : await db(req).emailSettings.create({ data });
    await audit(db(req), req, 'EMAIL_SETTINGS_UPDATE', 'email_settings', row.id, undefined, { smtpHost: row.smtpHost, smtpUser: row.smtpUser, mailFrom: row.mailFrom });
    return { ok: true, passwordSet: !!row.smtpPassEnc };
  }

  @Post('settings/email/test')
  @HttpCode(200)
  async testEmail(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'settings.manage');
    const { to } = parse(z.object({ to: z.string().refine(isEmail, 'Invalid email') }).strict(), body);
    const smtp = await this.resolveSmtp(req);
    if (!smtp) throw new ServiceUnavailableException({ code: 'EMAIL_NOT_CONFIGURED', message: 'Set the SMTP server first.' });
    const { from, replyTo, mailbox } = await this.sender(req, smtp);
    try {
      await this.mail.send(smtp, { from, replyTo, to: to.trim(), subject: 'SBG test email', text: 'This is a test email from your SBG workspace. SMTP is working.' });
    } catch (e) {
      throw bad('EMAIL_FAILED', `Could not send: ${String((e as any)?.message).slice(0, 220)}`);
    }
    return { ok: true, sentAs: mailbox };
  }

  // ───────── Email a printable document ─────────

  @Post('documents/email')
  async emailDocument(@Req() req: AppRequest, @Body() body: unknown) {
    const b = parse(EmailDoc, body);
    const [route, query = ''] = b.path.replace(/^\/+/, '').split('?');
    const match = RENDERABLE.find(([re]) => re.test(route));
    if (!match || /\.\.|\\|\/\//.test(route) || (query && !/^[\w=&%.,:+-]*$/.test(query))) throw bad('BAD_DOCUMENT', 'This document cannot be emailed');
    need(req, ...match[1]);
    const cc = b.cc ? emails(b.cc) : undefined;
    if (cc?.some((e) => !isEmail(e))) throw bad('BAD_CC', 'A CC address is invalid');

    const smtp = await this.resolveSmtp(req);
    if (!smtp) throw new ServiceUnavailableException({ code: 'EMAIL_NOT_CONFIGURED', message: 'Email sending is not set up. Configure it in Settings → Email (SMTP).' });
    const { from, replyTo, mailbox } = await this.sender(req, smtp); // From = mailbox, user shown by name + reply-to

    const token = randomToken();
    const session = await this.pdb.userSession.create({
      data: { userId: uid(req), sessionHash: sha256(token), ip: clientIp(req), userAgent: 'sbg-pdf', expiresAt: new Date(Date.now() + 120_000) },
    });
    try {
      const filename = b.filename.endsWith('.pdf') ? b.filename : `${b.filename}.pdf`;
      const pdf = await this.pdf.render(`${req.tenant!.slug}/${route}${query ? `?${query}` : ''}`, token);
      await this.mail.send(smtp, { from, replyTo, to: b.to.trim(), cc, subject: b.subject, text: b.message || b.subject, attachments: [{ filename, content: pdf }] });
      await audit(db(req), req, 'DOCUMENT_EMAIL', 'document', undefined, undefined, { path: b.path, to: b.to, cc, from });
      return { ok: true, sentAs: mailbox };
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      new Logger('Mail').error(`email failed for ${route}: ${String((e as any)?.message).slice(0, 300)}`);
      throw bad('EMAIL_FAILED', 'Could not generate or send the document. Check the recipient and SMTP settings.');
    } finally {
      await this.pdb.userSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } }).catch(() => {});
    }
  }
}
