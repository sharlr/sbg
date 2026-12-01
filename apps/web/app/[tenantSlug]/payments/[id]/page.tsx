'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTenant } from '@/components/TenantShell';
import { Badge, ErrorText, PrintButton, useApi } from '@/components/ui';
import { EmailButton } from '@/components/EmailButton';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const DEC: Record<string, number> = { DJF: 0, JPY: 0 };

/** Printable payment / advance receipt (same paper style as quotations and invoices). */
export default function PaymentReceiptPage() {
  const { id } = useParams<{ id: string }>();
  const { base, href } = useTenant();
  const { tr, locale } = useI18n();
  const { data: p, error } = useApi<any>(`${base}/payments/${id}`);
  if (!p) return <ErrorText error={error} />;
  const c = p.company ?? {};
  const cur: string = p.currencyCode;
  const nf = (v: unknown) => new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { minimumFractionDigits: DEC[cur] ?? 2, maximumFractionDigits: DEC[cur] ?? 2 }).format(Number(v ?? 0));
  const day = (v: string) => date(v, locale);
  const lines = (s?: string | null) => (s ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const isIn = p.direction === 'IN';
  const party = p.client ?? p.supplier ?? {};
  const advance = p.allocations.length === 0;
  const title = isIn
    ? advance ? tr('Advance Receipt', 'Reçu d’avance') : tr('Payment Receipt', 'Reçu de paiement')
    : advance ? tr('Advance Payment', 'Avance fournisseur') : tr('Payment Made', 'Paiement fournisseur');

  return (
    <>
      <div className="page-head no-print">
        <h1>{title} {p.number} <Badge value={p.status} />{Number(p.unapplied) > 0 && <Badge value="ADVANCE" />}</h1>
        <div className="row"><Link href={href('payments')}>{tr('All payments', 'Tous les règlements')}</Link><EmailButton path={`payments/${id}`} filename={`${p.number}.pdf`} subject={`${title} ${p.number}`} to={party?.email ?? ''} /><PrintButton /></div>
      </div>
      <article className="doc-paper invoice">
        <header className="dp-top">
          <div className="dp-company">
            {c.logoData && <img src={c.logoData} alt={c.displayName} className="dp-logo" />}
            <div className="dp-company-name">{c.legalName ?? c.displayName}</div>
            {lines(c.address).map((l, i) => <div key={i}>{l}</div>)}
            {c.phone && <div>{c.phone}</div>}
            {c.email && <div>{c.email}</div>}
            {c.website && <div>{c.website}</div>}
          </div>
          <div className="dp-title-block">
            <div className="dp-title">{title}</div>
            <div className="dp-number"># {p.number}</div>
            {p.status === 'CANCELLED' && <div className="dp-balance"><div className="dp-balance-value" style={{ color: '#c0392b' }}>{tr('CANCELLED', 'ANNULÉ')}</div></div>}
          </div>
        </header>
        <section className="dp-meta">
          <div className="dp-billto">
            <div className="dp-billto-label">{isIn ? tr('Received From', 'Reçu de') : tr('Paid To', 'Payé à')}</div>
            <div className="dp-billto-name">{party.legalName ?? party.name}</div>
            {lines(party.address).map((l, i) => <div key={i}>{l}</div>)}
            {party.city && <div>{party.city}</div>}
          </div>
          <table className="dp-dates"><tbody>
            <tr><td>{tr('Payment Date :', 'Date :')}</td><td>{day(p.paymentDate)}</td></tr>
            <tr><td>{tr('Payment Mode :', 'Mode :')}</td><td>{p.method?.name ?? (p.account.isCash ? tr('Cash', 'Espèces') : p.account.name)}</td></tr>
            {p.reference && <tr><td>{tr('Reference :', 'Référence :')}</td><td>{p.reference}</td></tr>}
          </tbody></table>
        </section>
        <div className="receipt-amount">
          <div>{tr('Amount Received', 'Montant reçu')}</div>
          <div className="receipt-amount-value">{cur} {nf(p.amount)}</div>
        </div>
        {p.allocations.length > 0 && (
          <table className="dp-items">
            <thead><tr><th>{isIn ? tr('Invoice', 'Facture') : tr('Bill', 'Facture')} #</th><th>{tr('Date', 'Date')}</th><th className="dp-c-r">{tr('Document Amount', 'Montant de la pièce')}</th><th className="dp-c-r">{tr('Payment Applied', 'Montant imputé')}</th></tr></thead>
            <tbody>{p.allocations.map((a: any) => (
              <tr key={a.id}><td>{a.document.number}</td><td>{day(a.document.docDate)}</td><td className="dp-c-r">{nf(a.document.total)}</td><td className="dp-c-r">{nf(a.amount)}</td></tr>
            ))}</tbody>
          </table>
        )}
        <div className="dp-totals">
          <table><tbody>
            <tr><td>{tr('Amount Applied', 'Montant imputé')}</td><td>{nf(Number(p.amount) - Number(p.unapplied))}</td></tr>
            <tr className="dp-total"><td>{advance ? tr('Advance Amount', 'Montant de l’avance') : tr('Amount in Excess', 'Excédent (avance)')}</td><td>{cur} {nf(p.unapplied)}</td></tr>
          </tbody></table>
        </div>
        {p.notes && <section className="dp-notes"><div className="dp-notes-text">{p.notes}</div></section>}
        <div className="signatures"><div>{tr('Authorised signature', 'Signature autorisée')}</div><div>{isIn ? tr('Received by', 'Pour acquit') : tr('Supplier acknowledgement', 'Accusé du fournisseur')}</div></div>
        <footer className="dp-footer" />
      </article>
    </>
  );
}
