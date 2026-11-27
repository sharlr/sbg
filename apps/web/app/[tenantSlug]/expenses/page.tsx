'use client';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, CsvButton, ErrorText, Modal, RefSelect, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, money, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function ExpensesPage() {
  const { base, can } = useTenant();
  const { tr, locale } = useI18n();
  const highlight = useSearchParams().get('id');
  const [status, setStatus] = useState('');
  const list = useApi<any[]>(`${base}/expenses${status ? `?status=${status}` : ''}`);
  const [open, setOpen] = useState(false);
  const act = useAction();

  async function action(e: any, a: string) {
    if (await act.run(() => api(`${base}/expenses/${e.id}/${a}`, { method: 'POST' }))) await list.reload();
  }

  return (
    <>
      <div className="page-head">
        <h1>{tr('Expenses', 'Dépenses')}</h1>
        <div className="row">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{tr('All', 'Toutes')}</option>
            {['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].map((s) => <option key={s}>{s}</option>)}
          </select>
          {list.data && <CsvButton name="expenses" headers={['Number', 'Date', 'Account', 'Description', 'Currency', 'Amount', 'Status']}
            rows={list.data.map((e) => [e.number, String(e.expenseDate).slice(0, 10), e.expenseAccount.code, e.description, e.currencyCode, e.amount, e.status])} />}
          {can('expenses.write') && <button onClick={() => setOpen(true)}>{tr('New expense', 'Nouvelle dépense')}</button>}
        </div>
      </div>
      <ErrorText error={list.error || act.error} />
      <Card>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{tr('Number', 'Numéro')}</th><th>{tr('Date', 'Date')}</th><th>{tr('Category', 'Catégorie')}</th><th>{tr('Description', 'Description')}</th><th>{tr('Paid from', 'Payé depuis')}</th><th className="num">{tr('Amount', 'Montant')}</th><th>{tr('Status', 'Statut')}</th><th /></tr></thead>
            <tbody>{list.data?.map((e) => (
              <tr key={e.id} className={e.id === highlight ? 'highlight' : ''}>
                <td>{e.number}</td><td>{date(e.expenseDate, locale)}</td><td>{e.expenseAccount.name}</td><td>{e.description}{e.supplier && ` · ${e.supplier.name}`}</td>
                <td>{e.payAccount.code}</td><td className="num">{money(e.amount, e.currencyCode, locale)}</td><td><Badge value={e.status} /></td>
                <td className="actions">
                  {can('expenses.approve') && e.status === 'PENDING' && <>
                    <button className="link" onClick={() => action(e, 'approve')}>{tr('Approve & post', 'Approuver')}</button>
                    <button className="link danger" onClick={() => action(e, 'reject')}>{tr('Reject', 'Rejeter')}</button>
                  </>}
                  {can('expenses.approve') && e.status === 'APPROVED' && <button className="link danger" onClick={() => action(e, 'cancel')}>{tr('Cancel (reversal)', 'Annuler (extourne)')}</button>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      {open && <ExpenseForm onClose={() => setOpen(false)} onSaved={() => { setOpen(false); void list.reload(); }} />}
    </>
  );
}

function ExpenseForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { base, ctx } = useTenant();
  const { tr } = useI18n();
  const accounts = useApi<{ items: any[] }>(`${base}/r/accounts?limit=200`);
  const [currency, setCurrency] = useState(ctx.company?.baseCurrency ?? 'DJF');
  const [supplier, setSupplier] = useState('');
  const act = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body: any = { ...f, currencyCode: currency, supplierId: supplier || null };
    if (!f.rate) delete body.rate;
    if (await act.run(() => api(`${base}/expenses`, { method: 'POST', body }))) onSaved();
  }
  const items = accounts.data?.items ?? [];
  return (
    <Modal title={tr('New expense', 'Nouvelle dépense')} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="grid2">
          <label>{tr('Date', 'Date')}<input type="date" name="expenseDate" defaultValue={today()} required /></label>
          <label>{tr('Expense category', 'Catégorie de charge')}<select name="expenseAccountId" required><option value="">—</option>
            {items.filter((a) => a.accountType === 'EXPENSE' && a.isActive).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></label>
          <label>{tr('Paid from', 'Payé depuis')}<select name="payAccountId" required><option value="">—</option>
            {items.filter((a) => (a.isBank || a.isCash) && a.isActive).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></label>
          <label>{tr('Supplier (optional)', 'Fournisseur (optionnel)')}<RefSelect path={`${base}/r/suppliers/options`} value={supplier} onChange={setSupplier} /></label>
          <label>{tr('Amount', 'Montant')}<input name="amount" inputMode="decimal" required /></label>
          <label>{tr('Currency', 'Devise')}<input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} pattern="[A-Z]{3}" /></label>
          {currency !== ctx.company?.baseCurrency && <label>{tr('Rate to base', 'Taux vers base')}<input name="rate" inputMode="decimal" required /></label>}
        </div>
        <label>{tr('Description', 'Description')}<input name="description" required minLength={2} /></label>
        <p className="muted">{tr('The expense is posted to the ledger when approved.', 'La dépense est comptabilisée lors de son approbation.')}</p>
        <ErrorText error={act.error} />
        <button disabled={act.busy}>{tr('Submit', 'Soumettre')}</button>
      </form>
    </Modal>
  );
}
