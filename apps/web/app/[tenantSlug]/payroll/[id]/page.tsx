'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useRef, useState, type ChangeEvent } from 'react';
import { DeclarationTag, downloadInputs, downloadRunCsv, inputBody, inputsFromCsv, type InputBody, type InputRow } from '@/components/Payroll';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { num, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function PayrollRunPage() {
  const { id } = useParams<{ id: string }>();
  const { base, href, can } = useTenant();
  const { tr, locale } = useI18n();
  const router = useRouter();
  const run = useApi<any>(`${base}/payroll/runs/${id}`);
  const period: string | undefined = run.data?.period;
  const inputs = useApi<InputRow[]>(period ? `${base}/payroll/inputs?period=${period}` : null);
  const accounts = useApi<{ items: any[] }>(can('payments.write') ? `${base}/r/accounts?limit=500` : null);
  const [grid, setGrid] = useState<Record<string, InputBody> | null>(null);
  const [payAccount, setPayAccount] = useState('');
  const [msg, setMsg] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const act = useAction();
  if (!run.data) return <ErrorText error={run.error} />;
  const r = run.data;
  const t = r.totals;
  const draft = r.status === 'DRAFT';
  const write = can('payroll.write');
  const n = (v: unknown) => num(v ?? 0, locale);
  const inRun = new Set(r.payslips.map((p: any) => p.employeeId));
  const runInputs = (inputs.data ?? []).filter((x) => inRun.has(x.employeeId));

  async function reload() { await Promise.all([run.reload(), inputs.reload()]); }
  function startEdit() { setGrid(Object.fromEntries(runInputs.map((x) => [x.employeeId, inputBody(x)]))); }
  function cell(empId: string, k: keyof InputBody, v: string) {
    setGrid((g) => g && ({ ...g, [empId]: { ...g[empId], [k]: k === 'lateMinutes' ? Number(v || 0) : v } }));
  }
  async function saveGrid() {
    if (!grid) return;
    const rows = Object.values(grid).map((b) => ({ ...b, absentDays: b.absentDays || '0', advance: b.advance || '0', bonus: b.bonus || '0', otherDeduction: b.otherDeduction || '0' }));
    if (await act.run(() => api(`${base}/payroll/inputs`, { method: 'PUT', body: { period, rows } }))) { setGrid(null); await reload(); }
  }
  async function importFile(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    const { body, unknown } = inputsFromCsv(await file.text(), runInputs);
    if (!body.length) { act.setError(tr('No matching employee codes in the file.', 'Aucun matricule correspondant dans le fichier.')); return; }
    if (await act.run(() => api(`${base}/payroll/inputs`, { method: 'PUT', body: { period, rows: body } }))) {
      setMsg(tr(`${body.length} rows imported.`, `${body.length} lignes importées.`) + (unknown.length ? ` ${tr('Unknown codes skipped', 'Matricules inconnus ignorés')}: ${unknown.join(', ')}` : ''));
      await reload();
    }
  }
  async function post(path: string, body?: unknown, confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    if (await act.run(() => api(`${base}/payroll/runs/${id}/${path}`, { method: 'POST', ...(body !== undefined && { body }) }))) await reload();
  }
  async function remove() {
    if (!confirm(tr(`Delete draft payroll ${r.reference}?`, `Supprimer la paie brouillon ${r.reference} ?`))) return;
    if (await act.run(() => api(`${base}/payroll/runs/${id}`, { method: 'DELETE' }))) router.push(href('payroll'));
  }
  const printAll = href(`payroll/print?ids=${r.payslips.map((p: any) => p.id).join(',')}`);
  const NUM = ['absentDays', 'lateMinutes', 'advance', 'bonus', 'otherDeduction'] as const;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{r.reference} — {r.period} <Badge value={r.status === 'POSTED' ? 'APPROVED' : r.status} /></h1>
          <p className="muted">{r.branch?.name ?? tr('All branches', 'Toutes les agences')}</p>
        </div>
        <Link href={href('payroll')}>{tr('Back', 'Retour')}</Link>
      </div>
      <div className="stat-strip">
        {[[tr('Headcount', 'Effectif'), String(t.headcount)], [tr('Gross', 'Brut'), n(t.gross)], ['CNSS', n(t.cnss)], ['ITS', n(t.its)], [tr('Net + bonus', 'Net + prime'), n(t.netBonus)], [tr('Total cost', 'Coût total'), n(t.totalCost)]]
          .map(([k, v], i) => <div key={k} className={i === 4 ? 'strong' : ''}><span>{k}</span><b>{v}</b></div>)}
      </div>
      <ErrorText error={run.error || inputs.error || act.error} />
      {msg && <p className="ok">{msg}</p>}
      <Card>
        {grid ? (
          <>
            <p className="muted small">{tr('Edit everyone’s monthly inputs. Saving recomputes CNSS, ITS, gross and net for every employee.', 'Modifiez les saisies du mois. L’enregistrement recalcule CNSS, ITS, brut et net pour chacun.')}</p>
            <div className="table-wrap">
              <table className="hr-table grid-edit">
                <thead><tr><th>{tr('Employee', 'Employé')}</th><th>{tr('Branch', 'Agence')}</th><th>{tr('Absent days', 'Jours d’absence')}</th><th>{tr('Late (minutes)', 'Retard (minutes)')}</th><th>{tr('Advance', 'Avance')}</th><th>{tr('Bonus', 'Prime')}</th><th>{tr('Other deduction', 'Autre retenue')}</th></tr></thead>
                <tbody>{runInputs.map((x) => (
                  <tr key={x.employeeId}>
                    <td>{x.name}<div className="muted small">{x.code}</div></td><td>{x.branch ?? '—'}</td>
                    {NUM.map((k) => <td key={k}><input className="qty" inputMode="decimal" value={String(grid[x.employeeId]?.[k] ?? '')} onChange={(e) => cell(x.employeeId, k, e.target.value)} disabled={x.locked} /></td>)}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="table-wrap">
            <table className="hr-table">
              <thead><tr>
                <th>{tr('Employee', 'Employé')}</th><th>{tr('Branch', 'Agence')}</th><th>{tr('Declaration', 'Déclaration')}</th><th className="num">{tr('Base', 'Base')}</th>
                <th className="num">{tr('Seniority', 'Ancienneté')}</th><th className="num">{tr('Absence', 'Absence')}</th><th className="num">CNSS</th><th className="num">ITS</th>
                <th className="num">{tr('Gross', 'Brut')}</th><th className="num">{tr('Advance', 'Avance')}</th><th className="num">{tr('Late deduction', 'Retenue retard')}</th>
                <th className="num">{tr('Other ded.', 'Autre ret.')}</th><th className="num">{tr('Net', 'Net')}</th><th className="num">{tr('Bonus', 'Prime')}</th><th className="num">{tr('Net + bonus', 'Net + prime')}</th><th />
              </tr></thead>
              <tbody>{r.payslips.map((p: any) => (
                <tr key={p.id}>
                  <td>{p.employee.firstName} {p.employee.lastName}<div className="muted small">{p.employee.code}</div></td><td>{p.branch?.name ?? '—'}</td>
                  <td><DeclarationTag value={p.declaration} short /></td>
                  <td className="num">{n(p.basic)}</td><td className="num">{n(p.seniority)}</td><td className="num">{n(p.absenceDeduction)}</td><td className="num">{n(p.cnss)}</td><td className="num">{n(p.its)}</td>
                  <td className="num">{n(p.gross)}</td><td className="num">{n(p.advance)}</td><td className="num">{n(p.lateDeduction)}</td><td className="num">{n(p.otherDeduction)}</td>
                  <td className={`num ${Number(p.net) < 0 ? 'neg' : ''}`}>{n(p.net)}</td><td className="num">{n(p.bonus)}</td>
                  <td className={`num ${Number(p.netBonus) < 0 ? 'neg' : ''}`}><strong>{n(p.netBonus)}</strong></td>
                  <td className="actions"><Link href={href(`payroll/print?ids=${p.id}`)} title={tr('Payslip', 'Bulletin')}>🖨</Link></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
      <div className="rp-foot">
        {grid ? <>
          <button onClick={saveGrid} disabled={act.busy}>💾 {tr('Save', 'Enregistrer')}</button>
          <button className="secondary" onClick={() => setGrid(null)}>{tr('Cancel', 'Annuler')}</button>
        </> : <>
          <Link className="button secondary" href={href('payroll')}>{tr('Close', 'Fermer')}</Link>
          {draft && write && <>
            <button className="secondary" onClick={() => downloadInputs(r.period, runInputs)}>⬇ {tr('Template', 'Modèle')}</button>
            <input ref={fileInput} type="file" accept=".csv,text/csv" hidden onChange={importFile} />
            <button className="secondary" onClick={() => fileInput.current?.click()} disabled={act.busy || !inputs.data}>⬆ {tr('Import Excel (CSV)', 'Importer Excel (CSV)')}</button>
            <button className="secondary" onClick={startEdit} disabled={!inputs.data}>✎ {tr('Edit', 'Modifier')}</button>
            <button className="secondary" onClick={() => post('recalculate')} disabled={act.busy} title={tr('Re-read salaries, CNSS, seniority and ITS brackets', 'Relire salaires, CNSS, ancienneté et barème ITS')}>↻ {tr('Recalculate', 'Recalculer')}</button>
          </>}
          <button className="secondary" onClick={() => downloadRunCsv(r.reference, r.payslips)}>⬇ CSV</button>
          <Link className="button secondary" href={printAll}>🖨 {tr('Print all', 'Tout imprimer')}</Link>
          {draft && write && <button className="danger-btn secondary" onClick={remove}>🗑 {tr('Delete', 'Supprimer')}</button>}
          {draft && write && <button onClick={() => post('post', undefined, tr('Approve this payroll? It is booked in the accounts and can no longer be edited.', 'Approuver cette paie ? Elle sera comptabilisée et ne pourra plus être modifiée.'))} disabled={act.busy}>✓ {tr('Approve', 'Approuver')}</button>}
          {r.status === 'POSTED' && can('payroll.write', 'payments.write') && <>
            <select value={payAccount} onChange={(e) => setPayAccount(e.target.value)}>
              <option value="">{tr('— pay from —', '— payer depuis —')}</option>
              {accounts.data?.items.filter((a) => (a.isBank || a.isCash) && a.isActive).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
            </select>
            <button onClick={() => post('pay', { accountId: payAccount, date: today() })} disabled={!payAccount || act.busy}>{tr('Record salary payment', 'Enregistrer le paiement')}</button>
          </>}
        </>}
      </div>
    </>
  );
}
