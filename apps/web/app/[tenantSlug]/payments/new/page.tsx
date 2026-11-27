'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { toBase64 } from '@/components/Attachments';
import { useTenant } from '@/components/TenantShell';
import { ErrorText, RefSelect, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, money, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const n = (v: string | undefined) => Number(v || 0) || 0;
const MAX_FILES = 5;
const MAX_SIZE = 10 * 1024 * 1024;

/** Record one customer receipt (or supplier payment) and spread it over several open invoices / bills. */
export default function RecordPaymentPage() {
  const { base, href, ctx } = useTenant();
  const { tr, locale } = useI18n();
  const router = useRouter();
  const sp = useSearchParams();
  const isIn = sp.get('direction') !== 'OUT';
  const baseCur = ctx.company?.baseCurrency ?? 'DJF';

  const [party, setParty] = useState(sp.get('party') ?? '');
  const [currency, setCurrency] = useState(sp.get('currency') ?? baseCur);
  const [amount, setAmount] = useState(sp.get('amount') ?? '');
  const [charges, setCharges] = useState('');
  const prefillDoc = sp.get('doc');
  const [alloc, setAlloc] = useState<Record<string, string>>(prefillDoc && sp.get('amount') ? { [prefillDoc]: sp.get('amount')! } : {});
  const [manual, setManual] = useState(!!prefillDoc); // once the user touches a row, typing the amount no longer re-spreads it
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [methodId, setMethodId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const act = useAction();

  const docs = useApi<any[]>(party ? `${base}/open-documents?${isIn ? 'clientId' : 'supplierId'}=${party}` : null);
  const accounts = useApi<{ items: any[] }>(`${base}/r/accounts?limit=500`);
  const methods = useApi<{ items: any[] }>(`${base}/r/payment-methods?limit=100`);

  // A party usually bills in one currency: follow it when nothing is open in the current one.
  useEffect(() => {
    const d = docs.data;
    if (d?.length && !d.some((x) => x.currencyCode === currency)) setCurrency(d[0].currencyCode);
  }, [docs.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (docs.data ?? []).filter((d) => d.currencyCode === currency);
  const shown = open.filter((d) => (!from || String(d.docDate).slice(0, 10) >= from) && (!to || String(d.docDate).slice(0, 10) <= to));
  const totalDue = r4(open.reduce((s, d) => s + Number(d.balance), 0));
  const used = r4(Object.entries(alloc).filter(([id]) => open.some((d) => d.id === id)).reduce((s, [, v]) => s + n(v), 0));
  const excess = r4(n(amount) - used);
  const fullAmount = totalDue > 0 && n(amount) === totalDue && open.every((d) => n(alloc[d.id]) === Number(d.balance));

  function spread(value: string) {
    let left = n(value);
    const next: Record<string, string> = {};
    for (const d of open) { // oldest first
      const take = r4(Math.min(left, Number(d.balance)));
      if (take > 0) next[d.id] = String(take);
      left = r4(left - take);
    }
    setAlloc(next);
  }
  function changeAmount(v: string) {
    setAmount(v);
    if (!manual) spread(v);
  }
  function setRow(id: string, v: string) {
    setManual(true);
    setAlloc((a) => ({ ...a, [id]: v }));
  }
  function payInFull(d: any) {
    setManual(true);
    const next: Record<string, string> = { ...alloc, [d.id]: String(Number(d.balance)) };
    setAlloc(next);
    const sum = r4(open.reduce((s, x) => s + n(next[x.id]), 0));
    if (sum > n(amount)) setAmount(String(sum)); // Pay in Full on several rows builds the amount received
  }
  function receivedFull(checked: boolean) {
    if (!checked) { setAmount(''); setAlloc({}); setManual(false); return; }
    setAmount(String(totalDue));
    setAlloc(Object.fromEntries(open.map((d) => [d.id, String(Number(d.balance))])));
  }
  function clearApplied() { setAlloc({}); setManual(true); }
  function pickParty(v: string) { setParty(v); setAlloc({}); setManual(false); }
  function pickMethod(id: string) {
    setMethodId(id);
    const m = methods.data?.items.find((x) => x.id === id);
    if (m?.accountId) setAccountId(m.accountId); // the channel's default account; can still be changed
  }
  function addFiles(list: FileList | null) {
    const picked = [...(list ?? [])];
    const tooBig = picked.find((f) => f.size > MAX_SIZE);
    if (tooBig) { act.setError(tr(`${tooBig.name}: files are limited to 10 MB`, `${tooBig.name} : fichiers limités à 10 Mo`)); return; }
    setFiles((cur) => [...cur, ...picked].slice(0, MAX_FILES));
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (excess < 0) { act.setError(tr('The amounts applied to invoices exceed the amount received.', 'Les montants imputés dépassent le montant reçu.')); return; }
    const f = new FormData(e.currentTarget);
    const allocations = open.filter((d) => n(alloc[d.id]) > 0).map((d) => ({ documentId: d.id, amount: String(r4(n(alloc[d.id]))) }));
    const saved = await act.run(async () => {
      const p = await api<any>(`${base}/payments`, {
        method: 'POST',
        body: {
          direction: isIn ? 'IN' : 'OUT', [isIn ? 'clientId' : 'supplierId']: party, paymentDate: f.get('paymentDate'), accountId, ...(methodId && { methodId }),
          currencyCode: currency, ...(currency !== baseCur && { rate: f.get('rate') }), amount, ...(n(charges) > 0 && { bankCharges: charges }),
          reference: f.get('reference') || undefined, notes: f.get('notes') || undefined, allocations,
        },
      });
      for (const file of files) await api(`${base}/files/payment/${p.id}`, { method: 'POST', body: { fileName: file.name, data: await toBase64(file) } });
      return p;
    });
    if (saved) router.push(href(`payments/${saved.id}`));
  }

  const partyLabel = isIn ? tr('Customer Name', 'Client') : tr('Supplier Name', 'Fournisseur');
  return (
    <form className="rp" onSubmit={submit}>
      <div className="page-head">
        <h1>{isIn ? tr('Record Payment', 'Enregistrer un paiement') : tr('Pay Supplier', 'Payer un fournisseur')}</h1>
        <Link href={href('payments')} aria-label={tr('Close', 'Fermer')}>✕</Link>
      </div>

      <div className="rp-band">
        <label className="rp-field"><span className="req">{partyLabel}*</span>
          <RefSelect path={`${base}/r/${isIn ? 'clients' : 'suppliers'}/options`} value={party} onChange={pickParty} required placeholder={tr('Select', 'Choisir')} />
        </label>
        {party && docs.data && (
          <Link className="rp-due" href={href(isIn ? `clients/${party}` : `r/suppliers`)}>
            {tr('Outstanding', 'Encours')}: <strong>{money(totalDue, currency, locale)}</strong> · {open.length} {isIn ? tr('unpaid invoice(s)', 'facture(s) impayée(s)') : tr('unpaid bill(s)', 'facture(s) fournisseur impayée(s)')}
          </Link>
        )}
      </div>

      <div className="rp-fields">
        <label className="rp-field"><span className="req">{isIn ? tr('Amount Received', 'Montant reçu') : tr('Amount Paid', 'Montant payé')}*</span>
          <div>
            <div className="rp-money"><span>{currency}</span><input value={amount} onChange={(e) => changeAmount(e.target.value)} inputMode="decimal" pattern="\d{1,14}(\.\d{1,4})?" required /></div>
            {totalDue > 0 && <label className="check"><input type="checkbox" checked={fullAmount} onChange={(e) => receivedFull(e.target.checked)} /> {isIn ? tr('Received full amount', 'Montant total reçu') : tr('Paid full amount', 'Montant total payé')} ({money(totalDue, currency, locale)})</label>}
          </div>
        </label>
        <label className="rp-field"><span>{tr('Bank Charges (if any)', 'Frais bancaires (le cas échéant)')}</span>
          <input value={charges} onChange={(e) => setCharges(e.target.value)} inputMode="decimal" pattern="\d{1,14}(\.\d{1,4})?" />
        </label>
        <label className="rp-field"><span className="req">{tr('Currency', 'Devise')}*</span>
          <input value={currency} onChange={(e) => { setCurrency(e.target.value.toUpperCase()); setAlloc({}); }} pattern="[A-Z]{3}" required />
        </label>
        {currency !== baseCur && <label className="rp-field"><span className="req">{tr(`Rate (1 ${currency} = ? ${baseCur})`, `Taux (1 ${currency} = ? ${baseCur})`)}*</span><input name="rate" inputMode="decimal" required /></label>}
        <label className="rp-field"><span className="req">{tr('Payment Date', 'Date du paiement')}*</span><input type="date" name="paymentDate" defaultValue={today()} required /></label>
        <label className="rp-field"><span>{tr('Payment #', 'Paiement n°')}</span><input value={tr('Assigned automatically on save', 'Attribué automatiquement')} disabled /></label>
        <label className="rp-field"><span>{tr('Payment Mode', 'Mode de paiement')}</span>
          <select value={methodId} onChange={(e) => pickMethod(e.target.value)}>
            <option value="">—</option>
            {methods.data?.items.filter((m) => m.isActive).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label className="rp-field"><span className="req">{isIn ? tr('Deposit To', 'Déposé sur') : tr('Paid Through', 'Payé depuis')}*</span>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} required>
            <option value="">—</option>
            {accounts.data?.items.filter((a) => (a.isBank || a.isCash) && a.isActive).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}{a.currencyCode ? ` (${a.currencyCode})` : ''}</option>)}
          </select>
        </label>
        <label className="rp-field"><span>{tr('Reference#', 'Référence')}</span><input name="reference" maxLength={100} /></label>
      </div>

      {party && (
        <section className="rp-unpaid">
          <div className="row spread">
            <div className="row">
              <h2>{isIn ? tr('Unpaid Invoices', 'Factures impayées') : tr('Unpaid Bills', 'Factures fournisseur impayées')}</h2>
              <span className="rp-range">📅 <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={tr('From', 'Du')} /> – <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label={tr('To', 'Au')} />
                {(from || to) && <button type="button" className="link" onClick={() => { setFrom(''); setTo(''); }}>✕</button>}</span>
            </div>
            <button type="button" className="link" onClick={clearApplied}>{tr('Clear Applied Amount', 'Effacer les imputations')}</button>
          </div>
          {!open.length ? <p className="muted">{docs.data ? tr(`Nothing open in ${currency} — the whole amount is kept as an advance.`, `Rien d’ouvert en ${currency} — le montant entier est conservé comme avance.`) : '…'}</p> : (
            <div className="table-wrap">
              <table className="rp-table">
                <thead><tr><th>{tr('Date', 'Date')}</th><th>{isIn ? tr('Invoice Number', 'N° facture') : tr('Bill Number', 'N° facture')}</th><th className="num">{tr('Invoice Amount', 'Montant facture')}</th><th className="num">{tr('Amount Due', 'Reste dû')}</th><th className="num">{tr('Payment', 'Paiement')}</th></tr></thead>
                <tbody>
                  {shown.map((d) => (
                    <tr key={d.id}>
                      <td>{date(d.docDate, locale)}{d.dueDate && <div className={`small ${d.overdue ? 'danger' : 'muted'}`}>{tr('Due Date', 'Échéance')}: {date(d.dueDate, locale)}</div>}</td>
                      <td><Link href={href(`docs/${isIn ? 'invoices' : 'purchases'}/${d.id}`)} target="_blank">{d.number}</Link></td>
                      <td className="num">{money(d.total, d.currencyCode, locale)}</td>
                      <td className="num">{money(d.balance, d.currencyCode, locale)}</td>
                      <td className="num">
                        <input className={`rp-pay${n(alloc[d.id]) > Number(d.balance) ? ' invalid' : ''}`} inputMode="decimal" value={alloc[d.id] ?? ''} placeholder="0" onChange={(e) => setRow(d.id, e.target.value)} />
                        <div><button type="button" className="link small" onClick={() => payInFull(d)}>{tr('Pay in Full', 'Payer en totalité')}</button></div>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr><td colSpan={2} className="muted small">{isIn ? tr('**List contains only approved / sent invoices', '**Liste limitée aux factures approuvées / envoyées') : ''}</td><td /><td className="num">{tr('Total', 'Total')}</td><td className="num"><strong>{money(used, currency, locale)}</strong></td></tr></tfoot>
              </table>
            </div>
          )}

          <div className="rp-summary">
            <div><span>{isIn ? tr('Amount Received', 'Montant reçu') : tr('Amount Paid', 'Montant payé')} :</span><span>{money(n(amount), currency, locale)}</span></div>
            <div><span>{tr('Amount used for Payments', 'Montant imputé')} :</span><span>{money(used, currency, locale)}</span></div>
            {n(charges) > 0 && <div><span>{tr('Bank Charges', 'Frais bancaires')} :</span><span>{money(n(charges), currency, locale)}</span></div>}
            <div className={excess < 0 ? 'danger' : ''}><span>{excess !== 0 && '⚠ '}{excess < 0 ? tr('Over-applied', 'Excédent imputé') : tr('Amount in Excess', 'Montant en excédent')} :</span><span>{money(excess, currency, locale)}</span></div>
            {excess > 0 && <p className="muted small">{tr('The excess is kept as an advance and can be applied later from Payments → Apply.', 'L’excédent est conservé comme avance, imputable plus tard depuis Règlements → Imputer.')}</p>}
          </div>
        </section>
      )}

      <label>{tr('Notes (Internal use. Not visible to customer)', 'Notes (usage interne, non visibles du client)')}<textarea name="notes" rows={3} maxLength={1000} /></label>
      <div className="rp-files">
        <span>{tr('Attachments', 'Pièces jointes')}</span>
        <input ref={fileInput} type="file" hidden multiple accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        <button type="button" className="secondary" onClick={() => fileInput.current?.click()} disabled={files.length >= MAX_FILES}>⬆ {tr('Upload File', 'Joindre un fichier')}</button>
        <span className="muted small">{tr('You can upload a maximum of 5 files, 10MB each', '5 fichiers maximum, 10 Mo chacun')}</span>
        {files.map((f, i) => <span key={i} className="chip">{f.name} <button type="button" className="link" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={tr('Remove', 'Retirer')}>✕</button></span>)}
      </div>

      <ErrorText error={act.error || docs.error} />
      <div className="rp-foot">
        <button disabled={act.busy || excess < 0}>{act.busy ? tr('Saving…', 'Enregistrement…') : tr('Save as Paid', 'Enregistrer')}</button>
        <Link className="button secondary" href={href('payments')}>{tr('Cancel', 'Annuler')}</Link>
      </div>
    </form>
  );
}
