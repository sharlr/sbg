'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { AttachmentsModal } from '@/components/Attachments';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, CsvButton, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, money } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function PaymentsPage() {
  const { base, href, can } = useTenant();
  const { tr, locale } = useI18n();
  const sp = useSearchParams();
  const highlight = sp.get('id');
  const list = useApi<any[]>(`${base}/payments`);
  const [files, setFiles] = useState<any | null>(null);
  const [applying, setApplying] = useState<any | null>(null);
  const act = useAction();

  async function cancel(p: any) {
    if (!confirm(tr(`Cancel payment ${p.number}? A reversing entry will be posted.`, `Annuler le règlement ${p.number} ? Une extourne sera passée.`))) return;
    if (await act.run(() => api(`${base}/payments/${p.id}/cancel`, { method: 'POST' }))) await list.reload();
  }

  return (
    <>
      <div className="page-head">
        <h1>{tr('Payments', 'Règlements')}</h1>
        <div className="row">
          {list.data && <CsvButton name="payments" headers={['Number', 'Date', 'Direction', 'Party', 'Account', 'Currency', 'Amount', 'Status']}
            rows={list.data.map((p) => [p.number, String(p.paymentDate).slice(0, 10), p.direction, p.client?.legalName ?? p.supplier?.name, p.account.code, p.currencyCode, p.amount, p.status])} />}
          {can('payments.write') && <>
            <Link className="button" href={href('payments/new')}>{tr('Record customer payment', 'Enregistrer un encaissement')}</Link>
            <Link className="button secondary" href={href('payments/new?direction=OUT')}>{tr('Pay supplier', 'Payer un fournisseur')}</Link>
          </>}
        </div>
      </div>
      <ErrorText error={list.error || act.error} />
      <Card>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{tr('Number', 'Numéro')}</th><th>{tr('Date', 'Date')}</th><th /><th>{tr('Party', 'Tiers')}</th><th>{tr('Account', 'Compte')}</th><th>{tr('Allocated to', 'Imputé sur')}</th><th className="num">{tr('Amount', 'Montant')}</th><th className="num">{tr('Unapplied', 'Non imputé')}</th><th>{tr('Status', 'Statut')}</th><th /></tr></thead>
            <tbody>
              {list.data?.map((p) => (
                <tr key={p.id} className={p.id === highlight ? 'highlight' : ''}>
                  <td><Link href={href(`payments/${p.id}`)}>{p.number}</Link></td><td>{date(p.paymentDate, locale)}</td><td><Badge value={p.direction === 'IN' ? 'RECEIPT' : 'PAYMENT'} /></td>
                  <td>{p.client?.legalName ?? p.supplier?.name}</td><td>{p.account.code} · {p.account.name}</td>
                  <td>{p.allocations.map((a: any) => a.document.number).join(', ') || <span className="muted">—</span>}</td>
                  <td className="num">{money(p.amount, p.currencyCode, locale)}</td>
                  <td className="num">{Number(p.unapplied) > 0 ? <Badge value="ADVANCE" /> : null} {Number(p.unapplied) > 0 ? money(p.unapplied, p.currencyCode, locale) : '—'}</td>
                  <td><Badge value={p.status} /></td>
                  <td className="actions">
                    <Link href={href(`payments/${p.id}`)}>{tr('Receipt', 'Reçu')}</Link>
                    <button className="link" onClick={() => setFiles(p)}>{tr('Files', 'Fichiers')}</button>
                    {p.status === 'POSTED' && Number(p.unapplied) > 0 && can('payments.write') && <button className="link" onClick={() => setApplying(p)}>{tr('Apply', 'Imputer')}</button>}
                    {p.journalEntryId && can('accounting.read') && <Link href={href(`journals?id=${p.journalEntryId}`)}>{tr('Entry', 'Écriture')}</Link>}
                    {p.status === 'POSTED' && can('payments.write') && <button className="link danger" onClick={() => cancel(p)}>{tr('Cancel', 'Annuler')}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {files && <AttachmentsModal type="payment" entityId={files.id} title={files.number} onClose={() => setFiles(null)} />}
      {applying && <ApplyAdvance payment={applying} onClose={() => setApplying(null)} onDone={() => { setApplying(null); void list.reload(); }} />}
    </>
  );
}


/** Applies the unapplied part of an advance to open invoices / bills of the same party and currency. */
function ApplyAdvance({ payment, onClose, onDone }: { payment: any; onClose: () => void; onDone: () => void }) {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const isIn = payment.direction === 'IN';
  const docs = useApi<any[]>(`${base}/open-documents?${isIn ? `clientId=${payment.clientId}` : `supplierId=${payment.supplierId}`}`);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const act = useAction();
  const open = (docs.data ?? []).filter((d) => d.currencyCode === payment.currencyCode);
  const used = Object.values(alloc).reduce((s, v) => s + Number(v || 0), 0);

  function auto() {
    let left = Number(payment.unapplied);
    const next: Record<string, string> = {};
    for (const d of open) { const take = Math.min(left, Number(d.balance)); if (take > 0) next[d.id] = String(take); left -= take; }
    setAlloc(next);
  }
  async function submit() {
    const allocations = Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([documentId, amount]) => ({ documentId, amount }));
    if (await act.run(() => api(`${base}/payments/${payment.id}/apply`, { method: 'POST', body: { allocations } }))) onDone();
  }

  return (
    <Modal title={`${tr('Apply advance', 'Imputer l’avance')} ${payment.number}`} onClose={onClose} wide>
      <p>{payment.client?.legalName ?? payment.supplier?.name} · {tr('available', 'disponible')}: <strong>{money(payment.unapplied, payment.currencyCode, locale)}</strong></p>
      {!open.length ? <p className="muted">{tr('No open documents in this currency yet. The advance stays available.', 'Aucune pièce ouverte dans cette devise. L’avance reste disponible.')}</p> : (
        <>
          <div className="row spread"><span className="muted">{tr('Applying', 'Imputation')}: {money(used, payment.currencyCode, locale)}</span>
            <button type="button" className="secondary" onClick={auto}>{tr('Auto-allocate (oldest first)', 'Imputer automatiquement (plus anciennes d’abord)')}</button></div>
          <table>
            <thead><tr><th>{tr('Document', 'Pièce')}</th><th>{tr('Date', 'Date')}</th><th className="num">{tr('Open balance', 'Solde')}</th><th>{tr('Apply', 'Imputer')}</th></tr></thead>
            <tbody>{open.map((d) => (
              <tr key={d.id}><td>{d.number}</td><td>{date(d.docDate, locale)}</td><td className="num">{money(d.balance, d.currencyCode, locale)}</td>
                <td><input className="qty" inputMode="decimal" value={alloc[d.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [d.id]: e.target.value })} /></td></tr>
            ))}</tbody>
          </table>
        </>
      )}
      <ErrorText error={act.error || docs.error} />
      <div className="row"><button onClick={submit} disabled={act.busy || used <= 0 || used > Number(payment.unapplied) + 1e-9}>{tr('Apply', 'Imputer')}</button></div>
    </Modal>
  );
}
