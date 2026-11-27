'use client';
import Link from 'next/link';
import { useState } from 'react';
import { TransferForm } from '@/components/TransferForm';
import { useTenant } from '@/components/TenantShell';
import { Card, ErrorText, useApi } from '@/components/ui';

import { date, money } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function BankingPage() {
  const { base, href, can, ctx } = useTenant();
  const { tr, locale } = useI18n();
  const balances = useApi<any[]>(`${base}/banking/balances`);
  const transfers = useApi<any[]>(`${base}/transfers`);
  const [open, setOpen] = useState(false);
  const baseCur = ctx.company?.baseCurrency ?? 'DJF';

  return (
    <>
      <div className="page-head">
        <h1>{tr('Bank & cash', 'Banque & caisse')}</h1>
        <div className="row">
          {can('accounting.write') && <Link className="button secondary" href={href('r/accounts')}>{tr('Add bank / cash account', 'Ajouter un compte')}</Link>}
          {can('payments.write') && <button onClick={() => setOpen(true)}>{tr('Transfer between accounts', 'Virement interne')}</button>}
        </div>
      </div>
      <ErrorText error={balances.error || transfers.error} />
      <Card>
        <table>
          <thead><tr><th>{tr('Account', 'Compte')}</th><th>{tr('Type', 'Type')}</th><th className="num">{tr('Balance (base)', 'Solde (base)')}</th><th className="num">{tr('Balance (account currency)', 'Solde (devise du compte)')}</th><th /></tr></thead>
          <tbody>{balances.data?.map((a) => (
            <tr key={a.id}>
              <td>{a.code} · {a.name}</td><td>{a.isBank ? tr('Bank', 'Banque') : tr('Cash', 'Caisse')}</td>
              <td className="num">{money(a.baseBalance, baseCur, locale)}</td>
              <td className="num">{a.currencyCode && a.currencyCode !== baseCur ? money(a.fxBalance, a.currencyCode, locale) : '—'}</td>
              <td>{can('reports.financial') && <Link href={href(`reports/ledger?accountId=${a.id}`)}>{tr('Bank book', 'Livre de banque')}</Link>}</td>
            </tr>
          ))}</tbody>
        </table>
      </Card>
      <Card title={tr('Transfers', 'Virements')}>
        <table>
          <thead><tr><th>{tr('Number', 'Numéro')}</th><th>{tr('Date', 'Date')}</th><th>{tr('From', 'De')}</th><th>{tr('To', 'Vers')}</th><th className="num">{tr('Amount', 'Montant')}</th><th>{tr('Memo', 'Libellé')}</th></tr></thead>
          <tbody>{transfers.data?.map((t) => (
            <tr key={t.id}><td>{t.number}</td><td>{date(t.transferDate, locale)}</td><td>{t.fromAccount.code}</td><td>{t.toAccount.code}</td><td className="num">{money(t.amount, t.currencyCode, locale)}
              {t.toCurrencyCode && t.toCurrencyCode !== t.currencyCode && <div className="muted small">→ {money(t.toAmount, t.toCurrencyCode, locale)}</div>}
              {Number(t.charges) > 0 && <div className="muted small">{tr('charges', 'frais')} {money(t.charges, t.currencyCode, locale)}</div>}</td><td>{t.memo}</td></tr>
          ))}</tbody>
        </table>
      </Card>
      {open && <TransferForm accounts={balances.data ?? []} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); void balances.reload(); void transfers.reload(); }} />}
    </>
  );
}

