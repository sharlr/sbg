'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, CsvButton, ErrorText, PrintButton, RefSelect, useApi } from '@/components/ui';
import { EmailButton } from '@/components/EmailButton';
import { date, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const DEC: Record<string, number> = { DJF: 0, JPY: 0 };

interface Row { date: string; type: 'INVOICE' | 'PAYMENT'; id: string; number: string; dueDate?: string | null; amount: string; payment: string; balance: string }
interface Statement {
  client: { legalName: string; address: string | null; city: string | null; country: string | null }; company: any; currency: string; currencies: string[];
  mode: 'ALL' | 'UNPAID'; from: string; to: string; rows: Row[]; summary: { opening: string; invoiced: string; paid: string; balance: string };
}

/** Customer statement of account (all transactions, or unpaid invoices only), printable. */
export default function StatementPage() {
  const { base, href } = useTenant();
  const { tr, locale } = useI18n();
  const sp = useSearchParams();
  const [clientId, setClientId] = useState(sp.get('clientId') ?? '');
  const [from, setFrom] = useState(sp.get('from') ?? `${new Date().getFullYear()}-01-01`);
  const [to, setTo] = useState(sp.get('to') ?? today());
  const [mode, setMode] = useState<'ALL' | 'UNPAID'>(sp.get('mode') === 'UNPAID' ? 'UNPAID' : 'ALL');
  const [currency, setCurrency] = useState(sp.get('currency') ?? '');
  const qs = new URLSearchParams({ clientId, from, to, mode, ...(currency && { currency }) });
  const st = useApi<Statement>(clientId && from && to ? `${base}/statement?${qs}` : null);
  const s = st.data;

  const cur = s?.currency ?? '';
  const nf = (v: unknown) => new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { minimumFractionDigits: DEC[cur] ?? 2, maximumFractionDigits: DEC[cur] ?? 2 }).format(Number(v ?? 0));
  const day = (v: string) => date(v, locale);
  const lines = (x?: string | null) => (x ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const unpaid = s?.mode === 'UNPAID';
  const asOf = day(new Date().toISOString());
  const details = (r: Row) => (r.type === 'INVOICE' ? `${r.number}${r.dueDate ? ` - ${tr('due on', 'échéance')} ${day(r.dueDate)}` : ''}` : r.number);

  return (
    <>
      <div className="page-head no-print">
        <h1>{tr('Customer statement', 'Relevé de compte client')}</h1>
        <div className="row">
          {s && <CsvButton name={`statement-${s.client.legalName}-${from}-${to}`} headers={['Date', 'Transaction', 'Details', 'Amount', 'Payments', 'Balance']}
            rows={s.rows.map((r) => [r.date.slice(0, 10), r.type, details(r), r.amount, r.payment, r.balance])} />}
          {s && <EmailButton path={() => `statement?${qs}`} filename={`statement-${s.client.legalName}.pdf`} subject={`${tr('Statement of account', 'Relevé de compte')} — ${s.client.legalName}`} />}
          {s && <PrintButton />}
        </div>
      </div>
      <Card>
        <div className="filters no-print">
          <label className="grow">{tr('Client', 'Client')}<RefSelect path={`${base}/r/clients/options`} value={clientId} onChange={(v) => { setClientId(v); setCurrency(''); }} /></label>
          <label>{tr('From', 'Du')}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>{tr('To', 'Au')}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <label>{tr('Show', 'Afficher')}
            <select value={mode} onChange={(e) => setMode(e.target.value as 'ALL')}>
              <option value="ALL">{tr('All transactions', 'Toutes les opérations')}</option>
              <option value="UNPAID">{tr('Unpaid invoices only', 'Factures impayées seulement')}</option>
            </select>
          </label>
          {s && s.currencies.length > 1 && (
            <label>{tr('Currency', 'Devise')}
              <select value={s.currency} onChange={(e) => setCurrency(e.target.value)}>{s.currencies.map((c) => <option key={c}>{c}</option>)}</select>
            </label>
          )}
        </div>
      </Card>
      <ErrorText error={st.error} />
      {!clientId && <p className="muted no-print">{tr('Choose a client to see the statement.', 'Choisissez un client pour afficher le relevé.')}</p>}

      {s && (
        <article className="doc-paper invoice statement">
          <header className="dp-top">
            <div className="dp-company">
              {s.company?.logoData && <img src={s.company.logoData} alt={s.company.displayName} className="dp-logo" />}
            </div>
            <div className="dp-company st-company">
              <div className="dp-company-name">{s.company?.legalName ?? s.company?.displayName}</div>
              {lines(s.company?.address).map((l, i) => <div key={i}>{l}</div>)}
              {s.company?.phone && <div>{s.company.phone}</div>}
              {s.company?.email && <div>{s.company.email}</div>}
              {s.company?.website && <div>{s.company.website}</div>}
            </div>
          </header>

          <section className="st-meta">
            <div className="dp-billto">
              <div className="dp-billto-label">{tr('To', 'À')}</div>
              <div className="dp-billto-name">{s.client.legalName}</div>
              {lines(s.client.address).map((l, i) => <div key={i}>{l}</div>)}
              {[s.client.city, s.client.country].filter(Boolean).map((l, i) => <div key={i}>{l}</div>)}
            </div>
            <div className="st-right">
              <div className="st-title">{unpaid ? tr('Statement of Unpaid Invoices', 'Relevé des factures impayées') : tr('Statement of Accounts', 'Relevé de compte')}</div>
              <div className="st-period">{day(s.from)} {tr('To', 'au')} {day(s.to)}</div>
              <table className="st-summary">
                <thead><tr><th colSpan={2}>{tr('Account Summary', 'Résumé du compte')}</th></tr></thead>
                <tbody>
                  {!unpaid && <tr><td>{tr('Opening Balance', 'Solde d’ouverture')}</td><td>{cur} {nf(s.summary.opening)}</td></tr>}
                  <tr><td>{tr('Invoiced Amount', 'Montant facturé')}</td><td>{cur} {nf(s.summary.invoiced)}</td></tr>
                  <tr><td>{tr('Amount Paid', 'Montant payé')}</td><td>{cur} {nf(s.summary.paid)}</td></tr>
                  <tr className="st-due"><td>{tr(`Balance Due (As of ${asOf})`, `Solde dû (au ${asOf})`)}</td><td>{cur} {nf(s.summary.balance)}</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <table className="st-items">
            <thead><tr><th>{tr('Date', 'Date')}</th><th>{tr('Transactions', 'Opérations')}</th><th>{tr('Details', 'Détails')}</th><th className="dp-c-r">{tr('Amount', 'Montant')}</th><th className="dp-c-r">{tr('Payments', 'Paiements')}</th><th className="dp-c-r">{tr('Balance', 'Solde')}</th></tr></thead>
            <tbody>
              {!unpaid && (
                <tr><td>{day(s.from)}</td><td>***{tr('Opening Balance', 'Solde d’ouverture')}***</td><td /><td className="dp-c-r">{nf(s.summary.opening)}</td><td /><td className="dp-c-r">{nf(s.summary.opening)}</td></tr>
              )}
              {s.rows.map((r) => (
                <tr key={`${r.type}${r.id}`}>
                  <td className="nowrap">{day(r.date)}</td>
                  <td>{r.type === 'INVOICE' ? tr('Invoice', 'Facture') : tr('Payment Received', 'Paiement reçu')}</td>
                  <td><Link className="st-link" href={href(r.type === 'INVOICE' ? `docs/invoices/${r.id}` : `payments/${r.id}`)}>{details(r)}</Link></td>
                  <td className="dp-c-r">{r.type === 'INVOICE' ? nf(r.amount) : ''}</td>
                  <td className="dp-c-r">{nf(r.payment)}</td>
                  <td className="dp-c-r">{nf(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="st-total"><span>{tr(`Balance Due (As of ${asOf})`, `Solde dû (au ${asOf})`)}</span><span>{cur} {nf(s.summary.balance)}</span></div>
          <footer className="dp-footer" />
        </article>
      )}
    </>
  );
}
