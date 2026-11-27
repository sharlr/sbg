'use client';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { DeclarationTag } from '@/components/Payroll';
import { ResourceForm, type ResourceMeta } from '@/components/ResourcePage';
import { employmentLabel, ScheduleForm, scheduleLabel } from '@/components/Schedule';
import { useTenant } from '@/components/TenantShell';
import { Card, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { csvNumber, csvObjects } from '@/lib/csv';
import { date, downloadCsv, num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const TEMPLATE = ['code', 'first_name', 'last_name', 'branch', 'department', 'designation', 'phone', 'email', 'hire_date', 'declaration', 'base_salary', 'seniority_amount', 'cnss_amount', 'status', 'employment_type', 'contract_end'];

function years(hire: string | null) {
  if (!hire) return null;
  const h = new Date(hire); const now = new Date();
  let y = now.getUTCFullYear() - h.getUTCFullYear();
  if (now.getUTCMonth() < h.getUTCMonth() || (now.getUTCMonth() === h.getUTCMonth() && now.getUTCDate() < h.getUTCDate())) y--;
  return Math.max(0, y);
}

export default function EmployeesPage() {
  const { base, can } = useTenant();
  const { tr, locale } = useI18n();
  const list = useApi<any[]>(`${base}/employees/directory`);
  const meta = useApi<ResourceMeta[]>(`${base}/meta`).data?.find((m) => m.name === 'employees');
  const branches = useApi<{ id: string; label: string }[]>(`${base}/r/branches/options`);
  const [q, setQ] = useState('');
  const [branch, setBranch] = useState('');
  const [sort, setSort] = useState<{ key: 'code' | 'name'; asc: boolean }>({ key: 'name', asc: true });
  const [editing, setEditing] = useState<any | null>(null);
  const [schedule, setSchedule] = useState<any | null>(null);
  const [msg, setMsg] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const act = useAction();
  const pay = can('salaries.read');
  const write = can('employees.write');

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const name = (e: any) => `${e.firstName} ${e.lastName}`.trim();
    return (list.data ?? [])
      .filter((e) => (!branch || e.branchId === branch) && (!s || `${e.code} ${name(e)} ${e.designation?.name ?? ''}`.toLowerCase().includes(s)))
      .sort((a, b) => (sort.asc ? 1 : -1) * (sort.key === 'code' ? a.code.localeCompare(b.code, undefined, { numeric: true }) : name(a).localeCompare(name(b))));
  }, [list.data, q, branch, sort]);

  const head = (key: 'code' | 'name', label: string) => (
    <th><button className="link sort" onClick={() => setSort({ key, asc: sort.key === key ? !sort.asc : true })}>{label} {sort.key === key ? (sort.asc ? '▲' : '▼') : ''}</button></th>
  );

  async function remove(e: any) {
    if (!confirm(tr(`Remove ${e.firstName} ${e.lastName}?`, `Supprimer ${e.firstName} ${e.lastName} ?`))) return;
    if (await act.run(() => api(`${base}/r/employees/${e.id}`, { method: 'DELETE' }))) await list.reload();
  }
  function template() {
    downloadCsv('employees-template', TEMPLATE, [['EMP0001', 'ABASS', 'ABDILLAHI DJAMA', 'HQ', 'Restaurant', 'SERVEUR', '+253 77 00 00 00', '', '2023-10-01', 'DECLARED', '50000', '0', '3000', 'ACTIVE', 'PERMANENT', '']]);
  }
  async function importFile(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setMsg('');
    const objs = csvObjects(await file.text());
    const day = (v: string) => { const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v; };
    const rows = objs.filter((o) => o.code).map((o) => ({
      code: o.code, firstName: o.first_name || o.name || '', lastName: o.last_name || null, branch: o.branch || null, department: o.department || null,
      designation: o.designation || null, phone: o.phone || null, email: o.email || null, hireDate: o.hire_date ? day(o.hire_date) : null,
      declaration: (o.declaration || '').toUpperCase() || null, status: (o.status || '').toUpperCase() || null,
      monthlySalary: csvNumber(o.base_salary) || null, seniorityAmount: csvNumber(o.seniority_amount) || null, cnssAmount: csvNumber(o.cnss_amount) || null,
      employmentType: (o.employment_type || '').toUpperCase().replace(/[\s-]+/g, '_') || null, contractEnd: o.contract_end ? day(o.contract_end) : null,
    }));
    if (!rows.length) { act.setError(tr('No rows with a code found in the file.', 'Aucune ligne avec un matricule dans le fichier.')); return; }
    const r = await act.run(() => api<{ created: number; updated: number }>(`${base}/employees/import`, { method: 'POST', body: { rows } }));
    if (r) { setMsg(tr(`${r.created} created, ${r.updated} updated.`, `${r.created} créés, ${r.updated} mis à jour.`)); await list.reload(); }
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{tr('Employees', 'Employés')}</h1><p className="muted">{tr('Staff directory across every branch', 'Annuaire du personnel, toutes agences')}</p></div>
        {write && (
          <div className="row">
            <button className="secondary" onClick={template}>⬇ {tr('Template', 'Modèle')}</button>
            <input ref={fileInput} type="file" accept=".csv,text/csv" hidden onChange={importFile} />
            <button className="secondary" onClick={() => fileInput.current?.click()} disabled={act.busy}>⬆ {tr('Import Excel (CSV)', 'Importer Excel (CSV)')}</button>
            <button onClick={() => setEditing({ status: 'ACTIVE', declaration: 'DECLARED' })} disabled={!meta}>＋ {tr('New employee', 'Nouvel employé')}</button>
          </div>
        )}
      </div>
      <ErrorText error={list.error || act.error} />
      {msg && <p className="ok">{msg}</p>}
      <Card>
        <div className="row spread">
          <input type="search" placeholder={`🔍 ${tr('Search', 'Rechercher')}`} value={q} onChange={(e) => setQ(e.target.value)} className="grow-input" />
          <select value={branch} onChange={(e) => setBranch(e.target.value)}>
            <option value="">{tr('All branches', 'Toutes les agences')}</option>
            {branches.data?.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select>
        </div>
        <div className="table-wrap">
          <table className="hr-table">
            <thead><tr>
              {head('code', tr('Code', 'Matricule'))}{head('name', tr('Name', 'Nom'))}<th>{tr('Branch', 'Agence')}</th><th>{tr('Designation', 'Poste')}</th>
              {pay && <><th>{tr('Declaration', 'Déclaration')}</th><th className="num">{tr('Base salary', 'Salaire de base')}</th></>}
              <th>{tr('Working hours', 'Horaires')}</th><th>{tr('Hire date', 'Embauche')}</th><th className="num">{tr('Seniority', 'Ancienneté')}</th>{write && <th className="num">{tr('Actions', 'Actions')}</th>}
            </tr></thead>
            <tbody>
              {rows.map((e) => {
                const y = years(e.hireDate);
                return (
                  <tr key={e.id} className={e.status !== 'ACTIVE' ? 'muted' : ''}>
                    <td>{e.code}</td><td>{e.firstName} {e.lastName}{e.employmentType && e.employmentType !== 'PERMANENT' && <div><span className={`chip small emp-${e.employmentType}`}>{employmentLabel(e.employmentType, locale)}</span>{e.contractEnd && <span className="muted small"> → {date(e.contractEnd, locale)}</span>}</div>}</td><td>{e.branch?.name ?? '—'}</td><td>{e.designation?.name ?? '—'}</td>
                    {pay && <><td><DeclarationTag value={e.declaration} /></td><td className="num">{e.monthlySalary != null ? num(e.monthlySalary, locale) : '—'}</td></>}
                    <td className="small">{scheduleLabel(e, locale)}</td>
                    <td>{e.hireDate ? date(e.hireDate, locale) : '—'}</td>
                    <td className="num">{y === null ? '—' : `${y} ${tr(y === 1 ? 'year' : 'years', y === 1 ? 'an' : 'ans')}`}</td>
                    {write && <td className="actions num">
                      <button className="link" title={tr('Edit', 'Modifier')} onClick={() => setEditing(e)} disabled={!meta}>✎</button>
                      <button className="link" title={tr('Working hours', 'Horaires de travail')} onClick={() => setSchedule(e)}>🕒</button>
                      <button className="link danger" title={tr('Remove', 'Supprimer')} onClick={() => remove(e)}>🗑</button>
                    </td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">{rows.length} / {list.data?.length ?? 0}</p>
      </Card>
      {editing && meta && <ResourceForm meta={meta} row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void list.reload(); }} />}
      {schedule && <ScheduleForm employee={schedule} onClose={() => setSchedule(null)} onSaved={() => { setSchedule(null); void list.reload(); }} />}
    </>
  );
}
