'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { downloadRunCsv } from '@/components/Payroll';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, Empty, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function PayrollPage() {
  const { base, href, can } = useTenant();
  const { tr, locale } = useI18n();
  const router = useRouter();
  const runs = useApi<any[]>(`${base}/payroll/runs`);
  const [creating, setCreating] = useState(false);
  const [rules, setRules] = useState(false);
  const act = useAction();
  const n = (v: unknown) => num(v ?? 0, locale);
  const write = can('payroll.write');

  async function download(r: any) {
    const d = await act.run(() => api<any>(`${base}/payroll/runs/${r.id}`));
    if (!d) return;
    downloadRunCsv(r.reference, d.payslips);
  }
  async function remove(r: any) {
    if (!confirm(tr(`Delete draft payroll ${r.reference}?`, `Supprimer la paie brouillon ${r.reference} ?`))) return;
    if (await act.run(() => api(`${base}/payroll/runs/${r.id}`, { method: 'DELETE' }))) await runs.reload();
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{tr('Payroll', 'Paie')}</h1><p className="muted">{tr('Monthly payroll runs with CNSS and ITS', 'Paies mensuelles avec CNSS et ITS')}</p></div>
        <div className="row">
          {write && <button className="secondary" onClick={() => setRules(true)}>⚙ {tr('Payroll rules', 'Règles de paie')}</button>}
          {write && <button onClick={() => setCreating(true)}>＋ {tr('New payroll run', 'Nouvelle paie')}</button>}
        </div>
      </div>
      <ErrorText error={runs.error || act.error} />
      <Card>
        {runs.data && !runs.data.length ? <Empty>{tr('No payroll yet. Enter the month’s inputs, then create a run.', 'Aucune paie. Saisissez les variables du mois puis créez une paie.')}</Empty> : (
          <div className="table-wrap">
            <table className="hr-table">
              <thead><tr>
                <th>{tr('Period', 'Période')}</th><th>{tr('Reference', 'Référence')}</th><th>{tr('Branch', 'Agence')}</th><th className="num">{tr('Headcount', 'Effectif')}</th>
                <th className="num">{tr('Gross', 'Brut')}</th><th className="num">CNSS</th><th className="num">ITS</th><th className="num">{tr('Net + bonus', 'Net + prime')}</th>
                <th className="num">{tr('Total cost', 'Coût total')}</th><th>{tr('Status', 'Statut')}</th><th />
              </tr></thead>
              <tbody>{runs.data?.map((r) => (
                <tr key={r.id}>
                  <td><Link href={href(`payroll/${r.id}`)}>{r.period}</Link></td><td><code>{r.reference}</code></td><td>{r.branch?.name ?? tr('All branches', 'Toutes les agences')}</td>
                  <td className="num">{r.headcount}</td><td className="num">{n(r.gross)}</td><td className="num">{n(r.cnss)}</td><td className="num">{n(r.its)}</td>
                  <td className="num"><strong>{n(r.netBonus)}</strong></td><td className="num">{n(r.totalCost)}</td>
                  <td><Badge value={r.status === 'POSTED' ? 'APPROVED' : r.status} /></td>
                  <td className="actions num">
                    <Link href={href(`payroll/${r.id}`)} title={tr('Open', 'Ouvrir')}>▷</Link>
                    <button className="link" title={tr('Download CSV', 'Télécharger CSV')} onClick={() => download(r)}>⬇</button>
                    {write && r.status === 'DRAFT' && <button className="link danger" title={tr('Delete', 'Supprimer')} onClick={() => remove(r)}>🗑</button>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
      {creating && <NewRun onClose={() => setCreating(false)} onCreated={(id) => router.push(href(`payroll/${id}`))} />}
      {rules && <Rules onClose={() => setRules(false)} />}
    </>
  );
}

function NewRun({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const branches = useApi<{ id: string; label: string }[]>(`${base}/r/branches/options`);
  const act = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const run = await act.run(() => api<any>(`${base}/payroll/runs`, { method: 'POST', body: { period: f.get('period'), branchId: f.get('branchId') || null } }));
    if (run) onCreated(run.id);
  }
  return (
    <Modal title={tr('New payroll run', 'Nouvelle paie')} onClose={onClose}>
      <form onSubmit={submit}>
        <label>{tr('Period', 'Période')} *<input type="month" name="period" defaultValue={new Date().toISOString().slice(0, 7)} required /></label>
        <label>{tr('Branch', 'Agence')}
          <select name="branchId"><option value="">{tr('All branches', 'Toutes les agences')}</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select>
        </label>
        <p className="muted small">{tr('Takes every active employee with a base salary (not already in another run of that month), with the month’s payroll inputs.', 'Prend chaque employé actif avec un salaire de base (pas déjà dans une autre paie du mois), avec les saisies du mois.')}</p>
        <ErrorText error={act.error} />
        <div className="row"><button disabled={act.busy}>{tr('Create', 'Créer')}</button><button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button></div>
      </form>
    </Modal>
  );
}

function Rules({ onClose }: { onClose: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const s = useApi<any>(`${base}/payroll/settings`);
  const act = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (await act.run(() => api(`${base}/payroll/settings`, { method: 'PUT', body: f }))) onClose();
  }
  return (
    <Modal title={tr('Payroll rules', 'Règles de paie')} onClose={onClose}>
      {s.data && (
        <form onSubmit={submit}>
          <label>{tr('Days per month (absence = base ÷ days × absent days)', 'Jours par mois (absence = base ÷ jours × jours d’absence)')}<input name="daysPerMonth" type="number" min={1} max={31} defaultValue={s.data.daysPerMonth} required /></label>
          <label>{tr('Late deduction per minute', 'Retenue par minute de retard')}<input name="lateRatePerMinute" inputMode="decimal" defaultValue={Number(s.data.lateRatePerMinute)} required /></label>
          <label>{tr('Round the late deduction to the nearest (0 = no rounding)', 'Arrondir la retenue de retard au plus proche (0 = aucun)')}<input name="lateRounding" inputMode="decimal" defaultValue={Number(s.data.lateRounding)} required /></label>
          <p className="muted small">{tr('CNSS and seniority are entered per employee for now (Employees → edit). ITS comes from ITS brackets.', 'CNSS et ancienneté sont saisies par employé pour l’instant (Employés → modifier). L’ITS vient du barème ITS.')}</p>
          <ErrorText error={act.error} />
          <div className="row"><button disabled={act.busy}>{tr('Save', 'Enregistrer')}</button><button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button></div>
        </form>
      )}
      <ErrorText error={s.error} />
    </Modal>
  );
}
