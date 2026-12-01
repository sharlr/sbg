'use client';
import { useState, type FormEvent } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

interface EmailCfg { smtpHost: string | null; smtpPort: number; smtpSecure: boolean; smtpUser: string | null; mailFrom: string | null; passwordSet: boolean; envFallback: boolean }

export default function EmailSettingsPage() {
  const { base } = useTenant();
  const { tr } = useI18n();
  const cfg = useApi<EmailCfg>(`${base}/settings/email`);
  const act = useAction();
  const test = useAction();
  const [saved, setSaved] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [testMsg, setTestMsg] = useState('');
  const c = cfg.data;
  if (!c) return <ErrorText error={cfg.error} />;

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    const f = new FormData(e.currentTarget);
    const body: Record<string, unknown> = {
      smtpHost: String(f.get('smtpHost') || '').trim() || null,
      smtpPort: Number(f.get('smtpPort') || 587),
      smtpSecure: f.get('smtpSecure') === 'on',
      smtpUser: String(f.get('smtpUser') || '').trim() || null,
      mailFrom: String(f.get('mailFrom') || '').trim() || null,
    };
    const pw = String(f.get('smtpPassword') || '');
    if (pw) body.smtpPassword = pw; // only sent when changed
    if (await act.run(() => api(`${base}/settings/email`, { method: 'PATCH', body }))) { setSaved(true); await cfg.reload(); }
  }

  async function sendTest() {
    setTestMsg('');
    const r = await test.run(() => api<{ sentAs: string }>(`${base}/settings/email/test`, { method: 'POST', body: { to: testTo.trim() } }));
    if (r) setTestMsg(`${tr('Test email sent, shown as', 'E-mail de test envoyé, affiché comme')} ${r.sentAs}`);
  }

  return (
    <>
      <h1>{tr('Email (SMTP)', 'E-mail (SMTP)')}</h1>
      <p className="muted">{tr(
        'Used when you email a document (invoice, quote, statement, work order, payslip…). The sender shown is the signed-in user’s own email address.',
        'Utilisé pour envoyer un document par e-mail (facture, devis, relevé, ordre d’intervention, bulletin…). L’expéditeur affiché est l’adresse e-mail de l’utilisateur connecté.')}</p>

      <Card title={tr('SMTP server', 'Serveur SMTP')}>
        <form onSubmit={save}>
          <label>{tr('Host', 'Hôte')}<input name="smtpHost" defaultValue={c.smtpHost ?? ''} placeholder="mail.yourdomain.com" /></label>
          <div className="row">
            <label>{tr('Port', 'Port')}<input name="smtpPort" type="number" min={1} max={65535} defaultValue={c.smtpPort} style={{ width: 120 }} /></label>
            <label className="check"><input name="smtpSecure" type="checkbox" defaultChecked={c.smtpSecure} /> {tr('Implicit TLS (port 465)', 'TLS implicite (port 465)')}</label>
          </div>
          <label>{tr('Username', 'Identifiant')}<input name="smtpUser" defaultValue={c.smtpUser ?? ''} autoComplete="off" placeholder="no-reply@yourdomain.com" /></label>
          <label>{tr('Password', 'Mot de passe')}<input name="smtpPassword" type="password" autoComplete="new-password" placeholder={c.passwordSet ? tr('•••••••• (leave blank to keep)', '•••••••• (laisser vide pour conserver)') : ''} /></label>
          <label>{tr('From address', 'Adresse d’expédition')}<input name="mailFrom" defaultValue={c.mailFrom ?? ''} placeholder={tr('blank = same as username', 'vide = identique à l’identifiant')} /></label>
          <p className="muted">{tr(
            'Must be the mailbox you authenticate with above (e.g. the same address as Username), or an alias it is allowed to send as. Leave blank to use the Username. Emails are sent FROM this mailbox, showing the sending user’s name, with Reply-To set to that user — providers like Office 365 and Gmail reject any other sender.',
            'Doit être la boîte avec laquelle vous vous authentifiez ci-dessus (ex. la même adresse que l’identifiant), ou un alias autorisé. Laissez vide pour utiliser l’identifiant. Les e-mails partent DE cette boîte, au nom de l’utilisateur expéditeur, avec Répondre-à vers cet utilisateur — Office 365 et Gmail refusent tout autre expéditeur.')}</p>
          <ErrorText error={act.error} />
          <div className="row">
            <button type="submit" disabled={act.busy}>{tr('Save', 'Enregistrer')}</button>
            {saved && <span className="muted">✅ {tr('Saved', 'Enregistré')}</span>}
          </div>
        </form>
      </Card>

      <Card title={tr('Send a test email', 'Envoyer un e-mail de test')}>
        {!c.smtpHost && !c.envFallback && <p className="muted">⚠ {tr('Set the SMTP server above first.', 'Configurez d’abord le serveur SMTP ci-dessus.')}</p>}
        <div className="row">
          <label className="grow">{tr('Send test to', 'Envoyer le test à')}<input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@yourdomain.com" /></label>
        </div>
        <ErrorText error={test.error} />
        <div className="row">
          <button type="button" className="secondary" onClick={sendTest} disabled={test.busy || !testTo.trim()}>{test.busy ? tr('Sending…', 'Envoi…') : tr('Send test', 'Envoyer le test')}</button>
          {testMsg && <span className="muted">✅ {testMsg}</span>}
        </div>
      </Card>
    </>
  );
}
