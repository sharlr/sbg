'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { DocPaper } from '@/components/DocPaper';
import { LinesEditor, linesBody, toLines, type Line } from '@/components/LinesEditor';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, ErrorText, PrintButton, RefSelect, useAction, useApi } from '@/components/ui';
import { EmailButton } from '@/components/EmailButton';
import { api } from '@/lib/api';
import { date, isoDay, money, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const TITLES: Record<string, [string, string]> = { quotations: ['Quotation', 'Devis'], invoices: ['Invoice', 'Facture'], purchases: ['Supplier bill', 'Facture fournisseur'] };

export default function DocumentPage() {
  const { kind, id } = useParams<{ kind: string; id: string }>();
  const { base } = useTenant();
  const isNew = id === 'new';
  const doc = useApi<any>(isNew ? null : `${base}/docs/${kind}/${id}`);
  if (!isNew && !doc.data) return <ErrorText error={doc.error} />;
  if (isNew || doc.data.status === 'DRAFT') return <DocEditor kind={kind} doc={isNew ? null : doc.data} onSaved={doc.reload} />;
  return <DocView kind={kind} doc={doc.data} reload={doc.reload} />;
}

function DocEditor({ kind, doc, onSaved }: { kind: string; doc: any | null; onSaved: () => void }) {
  const { base, ctx, href } = useTenant();
  const { tr, L, locale } = useI18n();
  const router = useRouter();
  const isPurchase = kind === 'purchases';
  const [party, setParty] = useState<string>(doc?.clientId ?? doc?.supplierId ?? '');
  const [currency, setCurrency] = useState<string>(doc?.currencyCode ?? ctx.company?.baseCurrency ?? 'DJF');
  const [lines, setLines] = useState<Line[]>(toLines(doc?.lines));
  const [discType, setDiscType] = useState<string>(doc?.discountType ?? '');
  const [discValue, setDiscValue] = useState<string>(doc?.discountType ? String(doc.discountValue) : '');
  const act = useAction();
  const base_ = ctx.company?.baseCurrency ?? 'DJF';

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body: any = {
      [isPurchase ? 'supplierId' : 'clientId']: party, docDate: f.get('docDate'), dueDate: f.get('dueDate') || null, currencyCode: currency,
      ...(currency !== base_ && { rate: f.get('rate') }), reference: f.get('reference') || null, notes: f.get('notes') || null, ...(!isPurchase && { subject: f.get('subject') || null }),
      ...(kind === 'invoices' && { invoiceType: f.get('invoiceType') }), ...(isPurchase && { warehouseId: f.get('warehouseId') || null }),
      lines: linesBody(lines),
      discountType: discType && Number(discValue) ? discType : null,
      ...(discType && Number(discValue) ? { discountValue: discValue } : {}),
    };
    const saved = await act.run(() => api(doc ? `${base}/docs/${kind}/${doc.id}` : `${base}/docs/${kind}`, { method: doc ? 'PATCH' : 'POST', body }));
    if (saved) {
      if (!doc) router.replace(href(`docs/${kind}/${saved.id}`));
      else onSaved();
    }
  }

  async function doAction(action: string) {
    if (await act.run(() => api(`${base}/docs/${kind}/${doc.id}/${action}`, { method: 'POST' }))) onSaved();
  }

  return (
    <>
      <div className="page-head">
        <h1>{L(TITLES[kind])} {doc ? doc.number : tr('(new)', '(nouveau)')} {doc && <Badge value={doc.status} />}</h1>
        <Link href={href(`docs/${kind}`)}>{tr('Back to list', 'Retour à la liste')}</Link>
      </div>
      <form onSubmit={submit}>
        <Card>
          <div className="grid3">
            <label>{isPurchase ? tr('Supplier', 'Fournisseur') : tr('Client', 'Client')} *
              <RefSelect path={`${base}/r/${isPurchase ? 'suppliers' : 'clients'}/options`} value={party} onChange={setParty} required />
            </label>
            <label>{tr('Date', 'Date')} *<input type="date" name="docDate" defaultValue={isoDay(doc?.docDate) || today()} required /></label>
            <label>{tr('Due date', 'Échéance')}<input type="date" name="dueDate" defaultValue={isoDay(doc?.dueDate)} /></label>
            <label>{tr('Currency', 'Devise')}<input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} pattern="[A-Z]{3}" required /></label>
            {currency !== base_ && <label>{tr(`Rate (1 ${currency} = ? ${base_})`, `Taux (1 ${currency} = ? ${base_})`)} *<input name="rate" defaultValue={doc ? String(doc.rate) : ''} inputMode="decimal" required /></label>}
            {kind === 'invoices' && (
              <label>{tr('Invoice type', 'Type de facture')}
                <select name="invoiceType" defaultValue={doc?.invoiceType ?? 'MATERIAL_SALE'}>
                  {['MONTHLY_SUPPORT', 'MATERIAL_SALE', 'INSTALLATION', 'REPAIR', 'MAINTENANCE', 'OTHER_SERVICE'].map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
                </select>
              </label>
            )}
            {isPurchase && <label>{tr('Receiving warehouse', 'Entrepôt de réception')}<RefSelectWarehouse base={base} initial={doc?.warehouseId} /></label>}
            <label>{tr('Reference', 'Référence')}<input name="reference" defaultValue={doc?.reference ?? ''} /></label>
          </div>
          {!isPurchase && <label>{tr('Subject', 'Objet')}<input name="subject" defaultValue={doc?.subject ?? ''} maxLength={300} placeholder={tr('What this document is for', 'Objet du document')} /></label>}
        </Card>
        <Card title={tr('Lines', 'Lignes')}>
          <LinesEditor lines={lines} setLines={setLines} discType={discType} setDiscType={setDiscType} discValue={discValue} setDiscValue={setDiscValue} currency={currency} isPurchase={isPurchase} />
          <label>{tr('Notes', 'Notes')}<textarea name="notes" defaultValue={doc?.notes ?? ''} rows={2} /></label>
        </Card>
        <ErrorText error={act.error} />
        <div className="row">
          <button disabled={act.busy}>{tr('Save draft', 'Enregistrer le brouillon')}</button>
          {doc && kind === 'invoices' && <button type="button" className="secondary" onClick={() => doAction('submit')}>{tr('Submit for approval', 'Soumettre pour approbation')}</button>}
          {doc && kind === 'invoices' && <ApproveButton onClick={() => doAction('approve')} />}
          {doc && kind === 'quotations' && <button type="button" className="secondary" onClick={() => doAction('approve')}>{tr('Approve', 'Approuver')}</button>}
          {doc && kind === 'purchases' && <button type="button" className="secondary" onClick={() => doAction('post')}>{tr('Post (receive stock & book payable)', 'Valider (réception & dette)')}</button>}
          {doc && <button type="button" className="link danger" onClick={() => doAction('cancel')}>{tr('Cancel document', 'Annuler le document')}</button>}
        </div>
      </form>
    </>
  );
}

function ApproveButton({ onClick }: { onClick: () => void }) {
  const { can } = useTenant();
  const { tr } = useI18n();
  return can('invoices.approve') ? <button type="button" className="secondary" onClick={onClick}>{tr('Approve & post', 'Approuver & comptabiliser')}</button> : null;
}

function RefSelectWarehouse({ base, initial }: { base: string; initial?: string }) {
  const [v, setV] = useState(initial ?? '');
  const opts = useApi<{ id: string; label: string }[]>(`${base}/r/warehouses/options`);
  useEffect(() => { if (!v && opts.data?.length === 1) setV(opts.data[0].id); }, [opts.data, v]);
  return (
    <select name="warehouseId" value={v} onChange={(e) => setV(e.target.value)}>
      <option value="">—</option>
      {opts.data?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  );
}

function DocView({ kind, doc, reload }: { kind: string; doc: any; reload: () => void }) {
  const { base, href, can } = useTenant();
  const { tr, L, locale } = useI18n();
  const router = useRouter();
  const act = useAction();
  const c = doc.company ?? {};
  const hasAlt = kind !== 'purchases' && !!(c.altCompanyName || c.altLogoData);
  const [variant, setVariant] = useState<'standard' | 'alternate'>('standard');
  const party = doc.client ?? doc.supplier;
  const cur = doc.currencyCode;

  async function doAction(action: string) {
    const r = await act.run(() => api(`${base}/docs/${kind}/${doc.id}/${action}`, { method: 'POST' }));
    if (r && action === 'convert') router.push(href(`docs/invoices/${r.id}`));
    else if (r) reload();
  }
  const actions: [string, string, string, boolean][] = kind === 'quotations'
    ? [['send', 'Mark sent', 'Marquer envoyé', doc.status === 'APPROVED'], ['accept', 'Accepted', 'Accepté', ['APPROVED', 'SENT'].includes(doc.status)],
      ['reject', 'Rejected', 'Refusé', ['APPROVED', 'SENT'].includes(doc.status)], ['convert', 'Convert to invoice', 'Convertir en facture', ['APPROVED', 'SENT', 'ACCEPTED'].includes(doc.status)],
      ['cancel', 'Cancel', 'Annuler', ['APPROVED', 'SENT'].includes(doc.status)]]
    : kind === 'invoices'
      ? [['approve', 'Approve & post', 'Approuver & comptabiliser', doc.status === 'PENDING_APPROVAL' && can('invoices.approve')],
        ['send', 'Mark sent', 'Marquer envoyée', doc.status === 'APPROVED'],
        ['cancel', 'Cancel (reversal)', 'Annuler (extourne)', ['PENDING_APPROVAL', 'APPROVED', 'SENT'].includes(doc.status) && Number(doc.paidAmount) === 0 && can('invoices.approve')]]
      : [['cancel', 'Cancel (reversal)', 'Annuler (extourne)', doc.status === 'POSTED' && Number(doc.paidAmount) === 0]];

  return (
    <>
      <div className="page-head no-print">
        <h1>{L(TITLES[kind])} {doc.number} <Badge value={doc.status} />{doc.overdue && <Badge value="OVERDUE" />}</h1>
        <div className="row">
          {actions.filter(([, , , show]) => show).map(([a, en, fr]) => <button key={a} className={a === 'cancel' ? 'secondary' : ''} onClick={() => doAction(a)} disabled={act.busy}>{tr(en, fr)}</button>)}
          {kind !== 'quotations' && can('payments.write') && ['APPROVED', 'SENT', 'PARTIALLY_PAID', 'POSTED'].includes(doc.status) &&
            <Link className="button" href={href(`payments/new?direction=${kind === 'invoices' ? 'IN' : 'OUT'}&party=${party.id}&doc=${doc.id}&amount=${doc.balance}&currency=${cur}`)}>
              {Number(doc.paidAmount) > 0 ? tr('Pay balance', 'Régler le solde') : tr('Record payment', 'Enregistrer un règlement')}
            </Link>}
          {doc.journalEntryId && can('accounting.read') && <Link href={href(`journals?id=${doc.journalEntryId}`)}>{tr('Journal entry', 'Écriture')}</Link>}
          {hasAlt && (
            <select value={variant} onChange={(e) => setVariant(e.target.value as 'standard' | 'alternate')} aria-label={tr('Print format', 'Format d’impression')}>
              <option value="standard">{tr('Format', 'Format')}: {c.legalName ?? c.displayName}</option>
              <option value="alternate">{tr('Format', 'Format')}: {c.altCompanyName || tr('Secondary', 'Secondaire')}</option>
            </select>
          )}
          <EmailButton path={`docs/${kind}/${doc.id}`} filename={`${doc.number}.pdf`} subject={`${L(TITLES[kind])} ${doc.number}`} to={party?.email ?? ''} />
          <PrintButton />
        </div>
      </div>
      <ErrorText error={act.error} />
      {kind !== 'quotations' && can('payments.write') && ['APPROVED', 'SENT', 'PARTIALLY_PAID', 'POSTED'].includes(doc.status) && Number(doc.balance) > 0 && (
        <AdvancesPanel kind={kind} doc={doc} partyId={party.id} onApplied={reload} />
      )}
      <DocPaper kind={kind} doc={doc} variant={variant} />
      {(doc.allocations?.length > 0 || doc.deliveries?.length > 0) && (
        <Card title={tr('Linked records', 'Pièces liées')}>
          <ul>
            {doc.allocations.map((a: any) => <li key={a.id}><Link href={href(`payments/${a.payment.id}`)}>{a.payment.number}</Link> · {date(a.payment.paymentDate, locale)} · {money(a.amount, cur, locale)} <Badge value={a.payment.status} /></li>)}
            {doc.deliveries.map((d: any) => <li key={d.id}><Link href={href(`deliveries/${d.id}`)}>{d.number}</Link> · {date(d.deliveryDate, locale)} <Badge value={d.status} /></li>)}
          </ul>
        </Card>
      )}
    </>
  );
}

/** Unapplied advances of this client/supplier (same currency) that can settle this document in one click. */
function AdvancesPanel({ kind, doc, partyId, onApplied }: { kind: string; doc: any; partyId: string; onApplied: () => void }) {
  const { base, href } = useTenant();
  const { tr, locale } = useI18n();
  const adv = useApi<any[]>(`${base}/advances?${kind === 'invoices' ? 'clientId' : 'supplierId'}=${partyId}`);
  const act = useAction();
  const usable = (adv.data ?? []).filter((p) => p.currencyCode === doc.currencyCode);
  if (!usable.length) return null;

  async function apply(p: any) {
    const amount = Math.min(Number(p.unapplied), Number(doc.balance));
    if (await act.run(() => api(`${base}/payments/${p.id}/apply`, { method: 'POST', body: { allocations: [{ documentId: doc.id, amount: String(amount) }] } }))) {
      await adv.reload();
      onApplied();
    }
  }

  return (
    <Card title={kind === 'invoices' ? tr('Advances received from this client', 'Avances reçues de ce client') : tr('Advances paid to this supplier', 'Avances versées à ce fournisseur')}>
      <table>
        <thead><tr><th>{tr('Payment', 'Règlement')}</th><th>{tr('Date', 'Date')}</th><th className="num">{tr('Available', 'Disponible')}</th><th /></tr></thead>
        <tbody>{usable.map((p) => (
          <tr key={p.id}>
            <td><Link href={href(`payments/${p.id}`)}>{p.number}</Link>{p.reference && <span className="muted"> · {p.reference}</span>}</td>
            <td>{date(p.paymentDate, locale)}</td>
            <td className="num">{money(p.unapplied, p.currencyCode, locale)}</td>
            <td className="actions"><button onClick={() => apply(p)} disabled={act.busy}>
              {tr('Apply', 'Imputer')} {money(Math.min(Number(p.unapplied), Number(doc.balance)), p.currencyCode, locale)}
            </button></td>
          </tr>
        ))}</tbody>
      </table>
      <ErrorText error={act.error} />
    </Card>
  );
}