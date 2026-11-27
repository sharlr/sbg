'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface On { baseCurrency: string; date: string; rates: { currencyCode: string; name: string; rate: string | null; rateDate: string | null }[] }

/** Enter a day's rates the way banks quote them ("1 USD = 178 DJF = 92 INR"); stored as rates to the base currency. */
export default function ExchangeRatesPage() {
  const { base, href, can } = useTenant();
  const { tr, locale } = useI18n();
  const [day, setDay] = useState(today());
  const [quote, setQuote] = useState('USD');
  const on = useApi<On>(`${base}/exchange-rates/on?date=${day}`);
  const [values, setValues] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const act = useAction();
  const write = can('accounting.write');
  const baseCur = on.data?.baseCurrency ?? 'DJF';
  const toBase = useMemo(() => {
    const m: Record<string, number> = { [baseCur]: 1 };
    for (const r of on.data?.rates ?? []) if (r.rate) m[r.currencyCode] = Number(r.rate);
    return m;
  }, [on.data, baseCur]);
  const codes = useMemo(() => [baseCur, ...(on.data?.rates ?? []).map((r) => r.currencyCode)], [on.data, baseCur]);

  // Prefill "1 quote = x currency" from the latest saved rates.
  useEffect(() => {
    const q = toBase[quote];
    const next: Record<string, string> = {};
    for (const c of codes) if (c !== quote && q && toBase[c]) next[c] = String(Math.round((q / toBase[c]) * 1e6) / 1e6);
    setValues(next);
  }, [toBase, quote, codes]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setMsg('');
    const rates = Object.fromEntries(Object.entries(values).filter(([c, v]) => c !== quote && Number(v) > 0));
    const r = await act.run(() => api<{ rates: Record<string, string> }>(`${base}/exchange-rates/day`, { method: 'POST', body: { date: day, quote, rates } }));
    if (r) { setMsg(tr(`Saved ${Object.keys(r.rates).length} rates for ${day}.`, `${Object.keys(r.rates).length} taux enregistrés pour le ${day}.`)); await on.reload(); }
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{tr('Exchange rates', 'Taux de change')}</h1><p className="muted">{tr(`Enter a day's rates as your bank quotes them. Everything is stored as a rate to ${baseCur}, your base currency.`, `Saisissez les taux du jour comme votre banque les donne. Tout est enregistré en taux vers ${baseCur}, votre devise de base.`)}</p></div>
        <div className="row">
          <Link className="button secondary" href={href('r/exchange-rates')}>{tr('History', 'Historique')}</Link>
          {can('accounting.write') && <Link className="button secondary" href={href('r/currencies')}>{tr('Currencies', 'Devises')}</Link>}
        </div>
      </div>
      <div className="grid2 fx-grid">
        <Card title={tr('Rates of the day', 'Taux du jour')}>
          <form onSubmit={save}>
            <div className="row">
              <label>{tr('Date', 'Date')}<input type="date" value={day} onChange={(e) => setDay(e.target.value)} required /></label>
              <label>{tr('Quoted against', 'Coté contre')}<select value={quote} onChange={(e) => setQuote(e.target.value)}>{codes.map((c) => <option key={c}>{c}</option>)}</select></label>
            </div>
            <table className="fx-table"><tbody>
              {codes.filter((c) => c !== quote).map((c) => (
                <tr key={c}>
                  <td className="nowrap">1 {quote} =</td>
                  <td><input value={values[c] ?? ''} onChange={(e) => setValues({ ...values, [c]: e.target.value })} inputMode="decimal" pattern="\d{1,10}(\.\d{1,8})?" disabled={!write} required={c === baseCur} /></td>
                  <td><strong>{c}</strong> {c === baseCur && <span className="muted small">({tr('base', 'base')})</span>}</td>
                </tr>
              ))}
            </tbody></table>
            <p className="muted small">{tr(`Example: quoted against USD, enter 178 for ${baseCur}, 92 for INR, 3.6725 for AED.`, `Exemple : coté contre USD, saisissez 178 pour ${baseCur}, 92 pour INR, 3,6725 pour AED.`)}</p>
            <ErrorText error={act.error} />
            {msg && <p className="ok">{msg}</p>}
            {write && <button disabled={act.busy}>{tr('Save rates for this date', 'Enregistrer les taux de ce jour')}</button>}
          </form>
        </Card>
        <Card title={tr(`Rates to ${baseCur} on ${day}`, `Taux vers ${baseCur} au ${day}`)}>
          <ErrorText error={on.error} />
          <table className="hr-table">
            <thead><tr><th>{tr('Currency', 'Devise')}</th><th className="num">1 = ? {baseCur}</th><th className="num">1 {baseCur} = ?</th><th>{tr('Rate date', 'Date du taux')}</th></tr></thead>
            <tbody>{on.data?.rates.map((r) => (
              <tr key={r.currencyCode} className={r.rate ? '' : 'faded'}>
                <td><strong>{r.currencyCode}</strong> <span className="muted small">{r.name}</span></td>
                <td className="num">{r.rate ? Number(r.rate).toLocaleString(locale, { maximumFractionDigits: 6 }) : '—'}</td>
                <td className="num">{r.rate ? (1 / Number(r.rate)).toLocaleString(locale, { maximumFractionDigits: 6 }) : '—'}</td>
                <td className={r.rateDate && r.rateDate.slice(0, 10) !== day ? 'muted small' : 'small'}>{r.rateDate ? date(r.rateDate, locale) : tr('none', 'aucun')}</td>
              </tr>
            ))}</tbody>
          </table>
          <p className="muted small">{tr('Transfers, payments and invoices in another currency use the latest rate on or before their date unless you type one.', 'Virements, règlements et factures en devise utilisent le dernier taux à leur date, sauf si vous en saisissez un.')}</p>
        </Card>
      </div>
    </>
  );
}
