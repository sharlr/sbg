'use client';
import { useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { ErrorText, Modal, useAction } from '@/components/ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

/**
 * "Send as email" action for any printable document. `path` is the tenant-relative print route
 * (e.g. `docs/invoices/<id>` or `statement?clientId=…`); pass a function to capture the live query.
 */
export function EmailButton({ path, filename, subject, to = '', disabled }: {
  path: string | (() => string); filename: string; subject: string; to?: string; disabled?: boolean;
}) {
  const { tr } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="secondary no-print" disabled={disabled} onClick={() => setOpen(true)}>✉ {tr('Email', 'E-mail')}</button>
      {open && <EmailModal path={typeof path === 'function' ? path() : path} filename={filename} subject={subject} to={to} onClose={() => setOpen(false)} />}
    </>
  );
}

function EmailModal({ path, filename, subject, to, onClose }: { path: string; filename: string; subject: string; to: string; onClose: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const act = useAction();
  const [form, setForm] = useState({ to, cc: '', subject, message: '' });
  const [sent, setSent] = useState(false);

  async function submit() {
    const ok = await act.run(() => api(`${base}/documents/email`, { method: 'POST', body: { path, filename, to: form.to, cc: form.cc || undefined, subject: form.subject, message: form.message || undefined } }));
    if (ok) setSent(true);
  }

  return (
    <Modal title={tr('Send document by email', 'Envoyer le document par e-mail')} onClose={onClose}>
      {sent ? (
        <>
          <p>✅ {tr('Email sent to', 'E-mail envoyé à')} <strong>{form.to}</strong>.</p>
          <div className="row"><button onClick={onClose}>{tr('Done', 'Terminé')}</button></div>
        </>
      ) : (
        <div>
          <label>{tr('To', 'À')}<input type="email" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} placeholder="client@example.com" /></label>
          <label>{tr('Cc (optional)', 'Cc (facultatif)')}<input value={form.cc} onChange={(e) => setForm({ ...form, cc: e.target.value })} placeholder={tr('comma-separated', 'séparés par des virgules')} /></label>
          <label>{tr('Subject', 'Objet')}<input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></label>
          <label>{tr('Message', 'Message')}<textarea rows={4} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} /></label>
          <p className="muted">📎 {filename} · {tr('attached as PDF', 'joint en PDF')}</p>
          <ErrorText error={act.error} />
          <div className="row">
            <button onClick={submit} disabled={act.busy || !form.to.trim()}>{act.busy ? tr('Sending…', 'Envoi…') : tr('Send', 'Envoyer')}</button>
            <button className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
