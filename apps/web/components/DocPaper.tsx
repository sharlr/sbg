'use client';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const DEC: Record<string, number> = { DJF: 0, JPY: 0 };

/**
 * Printable quotation / invoice / supplier bill in the company's standard layout:
 * logo + company block, big title, Bill To + dates, coloured item table, totals, notes.
 */
export function DocPaper({ kind, doc, variant = 'standard' }: { kind: string; doc: any; variant?: 'standard' | 'alternate' }) {
  const { tr, locale } = useI18n();
  const base = doc.company ?? {};
  // The alternate format swaps in the secondary logo, name and contacts (each falls back to the main one when left empty).
  const c = variant === 'alternate'
    ? {
      ...base, logoData: base.altLogoData ?? null, legalName: base.altCompanyName || base.legalName, displayName: base.altCompanyName || base.displayName,
      address: base.altAddress || base.address, phone: base.altPhone || base.phone, email: base.altEmail || base.email, website: base.altWebsite || base.website,
    }
    : base;
  const party = doc.client ?? doc.supplier ?? {};
  const cur: string = doc.currencyCode;
  const nf = (v: unknown, d: number) =>
    new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { minimumFractionDigits: d, maximumFractionDigits: d }).format(Number(v ?? 0));
  const amt = (v: unknown) => nf(v, DEC[cur] ?? 2);
  const withCode = (v: unknown) => `${cur} ${amt(v)}`;
  const day = (v: string | null) => (v ? date(v, locale) : '');

  const isInvoice = kind === 'invoices';
  const isQuote = kind === 'quotations';
  const title = isInvoice ? tr('Invoice', 'Facture') : isQuote ? tr('Quote', 'Devis') : tr('Bill', 'Facture fournisseur');
  const termDays = doc.dueDate ? Math.round((new Date(doc.dueDate).getTime() - new Date(doc.docDate).getTime()) / 86_400_000) : 0;
  const terms = termDays <= 0 ? tr('Due On Receipt', 'Payable à réception') : tr(`Net ${termDays}`, `${termDays} jours net`);
  const notes: string | null = doc.notes || (isInvoice ? c.invoiceNotes : isQuote ? c.quoteNotes : null) || null;
  const paid = Number(doc.paidAmount ?? 0);
  const lineDisc = doc.lines.some((l: any) => Number(l.discountPct) > 0);
  const lines = (s: string | null | undefined) => (s ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const partyLines = [...lines(party.address), ...[party.city, party.country].filter((x, i, a) => x && a.indexOf(x) === i && !lines(party.address).includes(x))];

  return (
    <article className={`doc-paper ${isQuote ? 'quote' : 'invoice'}`}>
      <header className="dp-top">
        <div className="dp-company">
          {c.logoData && <img src={c.logoData} alt={c.displayName} className="dp-logo" />}
          <div className="dp-company-name">{c.legalName ?? c.displayName}</div>
          {lines(c.address).map((l, i) => <div key={i}>{l}</div>)}
          {c.phone && <div>{c.phone}</div>}
          {c.email && <div>{c.email}</div>}
          {c.website && <div>{c.website}</div>}
          {c.taxId && <div>{tr('Tax ID', 'NIF')}: {c.taxId}</div>}
        </div>
        <div className="dp-title-block">
          <div className="dp-title">{title}</div>
          <div className="dp-number"># {doc.number}</div>
          {!isQuote && (
            <div className="dp-balance">
              <div className="dp-balance-label">{tr('Balance Due', 'Solde dû')}</div>
              <div className="dp-balance-value">{withCode(doc.balance)}</div>
            </div>
          )}
        </div>
      </header>

      <section className="dp-meta">
        <div className="dp-billto">
          <div className="dp-billto-label">{kind === 'purchases' ? tr('Bill From', 'Fournisseur') : tr('Bill To', 'Facturer à')}</div>
          <div className="dp-billto-name">{party.legalName ?? party.name}</div>
          {partyLines.map((l, i) => <div key={i}>{l}</div>)}
        </div>
        <table className="dp-dates">
          <tbody>
            <tr><td>{isQuote ? tr('Quote Date :', 'Date du devis :') : isInvoice ? tr('Invoice Date :', 'Date de facture :') : tr('Bill Date :', 'Date :')}</td><td>{day(doc.docDate)}</td></tr>
            {!isQuote && <tr><td>{tr('Terms :', 'Conditions :')}</td><td>{terms}</td></tr>}
            {!isQuote && <tr><td>{tr('Due Date :', 'Échéance :')}</td><td>{day(doc.dueDate ?? doc.docDate)}</td></tr>}
            {isQuote && doc.dueDate && <tr><td>{tr('Expiry Date :', 'Valable jusqu’au :')}</td><td>{day(doc.dueDate)}</td></tr>}
            {doc.reference && <tr><td>{tr('Reference :', 'Référence :')}</td><td>{doc.reference}</td></tr>}
          </tbody>
        </table>
      </section>

      {doc.subject && <section className="dp-subject"><div className="dp-billto-label">{tr('Subject :', 'Objet :')}</div><div>{doc.subject}</div></section>}

      <table className="dp-items">
        <thead>
          <tr>
            <th className="dp-c-n">#</th>
            <th>{tr('Item & Description', 'Article & description')}</th>
            <th className="dp-c-r">{tr('Qty', 'Qté')}</th>
            <th className="dp-c-r">{tr('Rate', 'Prix')}</th>
            {lineDisc && <th className="dp-c-r">{tr('Discount', 'Remise')}</th>}
            {Number(doc.taxTotal) > 0 && <th className="dp-c-r">{tr('Tax', 'TVA')}</th>}
            <th className="dp-c-r">{tr('Amount', 'Montant')}</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l: any, i: number) => {
            // First line = item title; the rest keep their blank lines as paragraph spacing.
            const raw = String(l.description ?? '').replace(/\r/g, '').replace(/^\n+/, '').split('\n');
            const head = raw[0]?.trim();
            const rest = raw.slice(1).map((x) => x.trimEnd());
            while (rest.length && !rest[rest.length - 1]) rest.pop();
            return (
              <tr key={l.id}>
                <td className="dp-c-n">{i + 1}</td>
                <td>
                  <div className="dp-item-title">{head ?? l.item?.name}</div>
                  {rest.length > 0 && <div className="dp-item-desc">{rest.map((r, j) => <div key={j}>{r || ' '}</div>)}</div>}
                </td>
                <td className="dp-c-r">{nf(l.qty, 2)}</td>
                <td className="dp-c-r">{amt(l.unitPrice)}</td>
                {lineDisc && <td className="dp-c-r">{Number(l.discountPct) > 0 ? `${nf(l.discountPct, Number.isInteger(Number(l.discountPct)) ? 0 : 2)}%` : ''}</td>}
                {Number(doc.taxTotal) > 0 && <td className="dp-c-r">{nf(l.taxRate, 0)}%</td>}
                <td className="dp-c-r">{amt(l.lineTotal)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="dp-totals">
        <table>
          <tbody>
            <tr><td>{tr('Sub Total', 'Sous-total')}</td><td>{amt(doc.subtotal)}</td></tr>
            {Number(doc.discountAmount) > 0 && (
              <tr className="dp-paid">
                <td>{tr('Discount', 'Remise')}{doc.discountType === 'PERCENT' ? ` (${nf(doc.discountValue, Number.isInteger(Number(doc.discountValue)) ? 0 : 2)}%)` : ''} <span>(-)</span></td>
                <td>{amt(doc.discountAmount)}</td>
              </tr>
            )}
            {Number(doc.taxTotal) > 0 && <tr><td>{tr('Tax', 'TVA')}</td><td>{amt(doc.taxTotal)}</td></tr>}
            <tr className="dp-total"><td>{isInvoice ? `${tr('Total', 'Total')} ${cur}` : tr('Total', 'Total')}</td><td>{withCode(doc.total)}</td></tr>
            {!isQuote && paid > 0 && <tr className="dp-paid"><td>{tr('Payment Made', 'Paiement reçu')} <span>(-)</span></td><td>{amt(paid)}</td></tr>}
            {!isQuote && paid > 0 && <tr className="dp-total"><td>{tr('Balance Due', 'Solde dû')}</td><td>{withCode(doc.balance)}</td></tr>}
          </tbody>
        </table>
      </div>

      {cur !== c.baseCurrency && c.baseCurrency && (
        <p className="dp-small">{tr('Exchange rate', 'Taux de change')}: 1 {cur} = {nf(doc.rate, 2)} {c.baseCurrency}</p>
      )}
      {notes && (
        <section className="dp-notes">
          {isQuote && <div className="dp-notes-title">{tr('Notes', 'Notes')}</div>}
          <div className="dp-notes-text">{notes}</div>
        </section>
      )}
      <footer className="dp-footer" />
    </article>
  );
}
