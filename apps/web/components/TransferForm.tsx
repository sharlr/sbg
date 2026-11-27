'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useTenant } from './TenantShell';
import { ErrorText, Modal, useAction, useApi } from './ui';
import { api } from '@/lib/api';
import { date, money, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

/** Transfer between own accounts: each side in its account's currency, with bank charges and the day's rates. */
export function TransferForm({ accounts, onClose, onSaved }: { accounts: any[]; onClose: () => void; onSaved: () => void }) {
  const { base, ctx, href } = useTenant();
  const { tr, locale } = useI18n();
  const baseCur = ctx.company?.baseCurrency ?? 'DJF';
  const [f, setF] = useState({ fromAccountId: '', toAccountId: '', transferDate: today(), amount: '', receivedAmount: '', charges: '', rate: '', toRate: '', memo: '', saveRates: true });
  const [touched, setTouched] = useState(false); // received amount typed by hand
  const rates = useApi<{ rates: { currencyCode: string; rate: string | null; rateDate: string | null }[] }>(`${base}/exchange-rates/on?date=${f.transferDate}`);
  const act = useAction();
  const from = accounts.find((a) => a.id === f.fromAccountId);
  const to = accounts.find((a) => a.id === f.toAccountId);
  const curA = from?.currencyCode || baseCur;
  const curB = to?.currencyCode || baseCur;
  const same = curA === curB;
  const known = (c: string) => (c === baseCur ? '1' : rates.data?.rates.find((r) => r.currencyCode === c)?.rate ?? '');
  const rateA = f.rate || known(curA);
  const rateB = same ? rateA : f.toRate || known(curB);
  const n = (v: string | number | null | undefined) => Number(v || 0);
  // Suggested amount received from the rates, until typed by hand.
  const suggested = !same && n(f.amount) && n(rateA) && n(rateB) ? String(Math.round(((n(f.amount) * n(rateA)) / n(rateB)) * 100) / 100) : '';
  const received = same ? (f.receivedAmount || f.amount) : touched ? f.receivedAmount : suggested;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const outBase = (n(f.amount) + n(f.charges)) * n(rateA);
  const inBase = n(received) * n(rateB);
  const chargesBase = (same ? n(f.charges) + n(f.amount) - n(received) : n(f.charges)) * n(rateA);
  const fxDiff = Math.round((outBase - inBase - chargesBase) * 100) / 100;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = { transferDate: f.transferDate, fromAccountId: f.fromAccountId, toAccountId: f.toAccountId, amount: f.amount, saveRates: f.saveRates };
    if (!same || (received && received !== f.amount)) body.receivedAmount = received;
    if (n(f.charges) > 0) body.charges = f.charges;
    if (curA !== baseCur && rateA) body.rate = String(rateA);
    if (!same && curB !== baseCur && rateB) body.toRate = String(rateB);
    if (f.memo) body.memo = f.memo;
    if (await act.run(() => api(`${base}/transfers`, { method: 'POST', body }))) onSaved();
  }
  const opts = accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name} ({a.currencyCode || baseCur})</option>);
  const rateHint = (c: string) => {
    const r = rates.data?.rates.find((x) => x.currencyCode === c);
    return r?.rateDate ? `${tr('Saved rate', 'Taux enregistré')}: ${Number(r.rate)} (${date(r.rateDate, locale)})` : tr('No saved rate yet', 'Aucun taux enregistré');
  };
  return (
    <Modal title={tr('Transfer between accounts', 'Virement interne')} onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="grid2">
          <label>{tr('From', 'De')} *<select value={f.fromAccountId} onChange={set('fromAccountId')} required><option value="">—</option>{opts}</select></label>
          <label>{tr('To', 'Vers')} *<select value={f.toAccountId} onChange={set('toAccountId')} required><option value="">—</option>{opts}</select></label>
          <label>{tr('Date', 'Date')} *<input type="date" value={f.transferDate} onChange={set('transferDate')} required /></label>
          <label>{tr('Amount sent', 'Montant envoyé')} ({curA}) *<input value={f.amount} onChange={set('amount')} inputMode="decimal" pattern="\d{1,14}(\.\d{1,4})?" required /></label>
          <label>{tr('Bank charges', 'Frais bancaires')} ({curA})<input value={f.charges} onChange={set('charges')} inputMode="decimal" pattern="\d{1,14}(\.\d{1,4})?" placeholder="0" /></label>
          <label>{tr('Amount received', 'Montant reçu')} ({curB}){!same && ' *'}
            <input value={received} onChange={(e) => { setTouched(true); setF({ ...f, receivedAmount: e.target.value }); }} inputMode="decimal" pattern="\d{1,14}(\.\d{1,4})?" required={!same} />
            {same && <span className="muted small">{tr('Lower than the amount sent if the receiving bank kept a fee (booked as bank charges).', 'Inférieur au montant envoyé si la banque réceptrice a prélevé des frais (comptés en frais bancaires).')}</span>}
          </label>
          {curA !== baseCur && <label>1 {curA} = ? {baseCur}<input value={f.rate} onChange={set('rate')} inputMode="decimal" placeholder={known(curA)} /><span className="muted small">{rateHint(curA)}</span></label>}
          {!same && curB !== baseCur && <label>1 {curB} = ? {baseCur}<input value={f.toRate} onChange={set('toRate')} inputMode="decimal" placeholder={known(curB)} /><span className="muted small">{rateHint(curB)}</span></label>}
        </div>
        {(curA !== baseCur || curB !== baseCur) && (
          <label className="check"><input type="checkbox" checked={f.saveRates} onChange={(e) => setF({ ...f, saveRates: e.target.checked })} /> {tr('Save the rates typed here in the exchange-rate table for this date', 'Enregistrer les taux saisis ici dans la table des taux pour cette date')}</label>
        )}
        <label>{tr('Memo', 'Libellé')}<input value={f.memo} onChange={set('memo')} maxLength={500} /></label>
        {from && to && n(f.amount) > 0 && (
          <div className="trf-preview">
            <div><strong>{from.code}</strong> −{money(n(f.amount) + n(f.charges), curA, locale)}</div>
            <div><strong>{to.code}</strong> +{money(n(received), curB, locale)}</div>
            {chargesBase > 0 && <div>{tr('Bank charges', 'Frais bancaires')}: {money(chargesBase, baseCur, locale)}</div>}
            {Math.abs(fxDiff) >= 0.01 && <div className={fxDiff > 0 ? 'error' : 'ok'}>{fxDiff > 0 ? tr('Exchange loss', 'Perte de change') : tr('Exchange gain', 'Gain de change')}: {money(Math.abs(fxDiff), baseCur, locale)}</div>}
          </div>
        )}
        <p className="muted small">{tr('Moving money between your own accounts is not income or expense; only bank charges and exchange differences reach profit and loss.', 'Un virement entre vos comptes n’est ni un produit ni une charge ; seuls les frais et les écarts de change vont au compte de résultat.')} <Link href={href('exchange-rates')}>{tr('Exchange rates', 'Taux de change')} →</Link></p>
        <ErrorText error={act.error || rates.error} />
        <button disabled={act.busy}>{tr('Post transfer', 'Enregistrer')}</button>
      </form>
    </Modal>
  );
}
