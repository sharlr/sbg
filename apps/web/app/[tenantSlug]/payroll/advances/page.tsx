'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, Empty, ErrorText, Modal, RefSelect, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, num, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function SalaryAdvancesPage() {
  const { base, href, can } = useTenant();
  const { tr, locale } = useI18n();
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const list = useApi<any[]>(`${base}/payroll/advances${period ? `?period=${period}` : ''}`);
  const [adding, setAdding] = useState(false);
  const act = useAction();
  const write = can('payroll.write') && can('payments.write');
  const total = (list.data ?? []).filter((a) => a.status === 'POSTED').reduce((s, a) => s + Number(a.amount), 0);

  async function cancel(a: any) {
    if (!confirm(tr(`Cancel the advance to ${a.employee.firstName}? The cash entry is reversed and the payroll input reduced.`, `Annuler l’avance à ${a.employee.firstName} ? L’écriture est extournée et la saisie de paie réduite.`))) return;
    if (await act.run(() => api(`${base}/payroll/advances/${a.id}/cancel`, { method: 'POST' }))) await list.reload();
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{tr('Salary advances', 'Avances sur salaire')}</h1><p className="muted">{tr('Cash given ahead of payday; recovered automatically from that month’s payslip', 'Argent versé avant la paie ; récupéré automatiquement sur le bulletin du mois')}</p></div>
        {write && <button onClick={() => setAdding(true)}>＋ {tr('New advance', 'Nouvelle avance')}</button>}
      </div>
      <Card>
        <div className="row spread">
          <label className="inline">{tr('Month', 'Mois')}<input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
          <span>{tr('Total', 'Total')}: <strong>{num(total, locale)}</strong></span>
        </div>
      </Card>
      <ErrorText error={list.error || act.error} />
      <Card>
        {list.data && !list.data.length ? <Empty>{tr('No advances this month.', 'Aucune avance ce mois-ci.')}</Empty> : (
          <div className="table-wrap">
            <table className="hr-table">
              <thead><tr><th>{tr('Date', 'Date')}</th><th>{tr('Employee', 'Employé')}</th><th>{tr('Paid from', 'Payé depuis')}</th><th className="num">{tr('Amount', 'Montant')}</th><th>{tr('Notes', 'Notes')}</th><th>{tr('Status', 'Statut')}</th><th /></tr></thead>
              <tbody>{list.data?.map((a) => (
                <tr key={a.id} className={a.status === 'CANCELLED' ? 'faded' : ''}>
                  <td>{date(a.advanceDate, locale)}</td><td>{a.employee.firstName} {a.employee.lastName}<div className="muted small">{a.employee.code}</div></td>
                  <td>{a.account.code} · {a.account.name}</td><td className="num">{num(a.amount, locale)}</td><td className="small">{a.notes ?? ''}</td><td><Badge value={a.status} /></td>
                  <td className="actions">
                    {a.journalEntryId && can('accounting.read') && <Link href={href(`journals?id=${a.journalEntryId}`)}>{tr('Entry', 'Écriture')}</Link>}
                    {write && a.status === 'POSTED' && <button className="link danger" onClick={() => cancel(a)}>{tr('Cancel', 'Annuler')}</button>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
      {adding && <AdvanceForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void list.reload(); }} />}
    </>
  );
}

function AdvanceForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const accounts = useApi<{ items: any[] }>(`${base}/r/accounts?limit=500`);
  const [employeeId, setEmployeeId] = useState('');
  const act = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (await act.run(() => api(`${base}/payroll/advances`, { method: 'POST', body: { employeeId, advanceDate: f.advanceDate, amount: f.amount, accountId: f.accountId, notes: f.notes || null } }))) onSaved();
  }
  return (
    <Modal title={tr('New salary advance', 'Nouvelle avance sur salaire')} onClose={onClose}>
      <form onSubmit={submit}>
        <label>{tr('Employee', 'Employé')} *<RefSelect path={`${base}/r/employees/options`} value={employeeId} onChange={setEmployeeId} required /></label>
        <div className="grid2">
          <label>{tr('Date', 'Date')} *<input type="date" name="advanceDate" defaultValue={today()} required /></label>
          <label>{tr('Amount', 'Montant')} *<input name="amount" inputMode="decimal" pattern="\d{1,14}(\.\d{1,4})?" required /></label>
        </div>
        <label>{tr('Paid from', 'Payé depuis')} *
          <select name="accountId" required>
            <option value="">—</option>
            {accounts.data?.items.filter((a) => (a.isBank || a.isCash) && a.isActive).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </label>
        <label>{tr('Notes', 'Notes')}<input name="notes" maxLength={300} /></label>
        <p className="muted small">{tr('Added to the employee’s payroll input for that month and deducted from the payslip.', 'Ajoutée à la saisie de paie du mois et déduite du bulletin.')}</p>
        <ErrorText error={act.error} />
        <div className="row"><button disabled={act.busy}>{tr('Save', 'Enregistrer')}</button><button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button></div>
      </form>
    </Modal>
  );
}
