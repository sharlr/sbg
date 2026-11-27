'use client';
import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { downloadInputs, inputBody, inputsFromCsv, type InputRow } from '@/components/Payroll';
import { useTenant } from '@/components/TenantShell';
import { Card, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const MONTHS: [string, string][] = [['January', 'Janvier'], ['February', 'Février'], ['March', 'Mars'], ['April', 'Avril'], ['May', 'Mai'], ['June', 'Juin'], ['July', 'Juillet'], ['August', 'Août'], ['September', 'Septembre'], ['October', 'Octobre'], ['November', 'Novembre'], ['December', 'Décembre']];

export default function PayrollInputsPage() {
  const { base, can } = useTenant();
  const { tr, locale } = useI18n();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<InputRow | 'new' | null>(null);
  const [msg, setMsg] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const period = `${year}-${String(month).padStart(2, '0')}`;
  const list = useApi<InputRow[]>(`${base}/payroll/inputs?period=${period}`);
  const act = useAction();
  const write = can('payroll.write');
  const n = (v: unknown) => num(v ?? 0, locale);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (list.data ?? []).filter((r) => !s || `${r.code} ${r.name}`.toLowerCase().includes(s));
  }, [list.data, q]);

  async function reset(r: InputRow) {
    if (!r.input || !confirm(tr(`Clear ${r.name}'s inputs for ${period}?`, `Effacer les saisies de ${r.name} pour ${period} ?`))) return;
    if (await act.run(() => api(`${base}/payroll/inputs/${r.input.id}`, { method: 'DELETE' }))) await list.reload();
  }
  async function importFile(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file || !list.data) return;
    setMsg('');
    const { body, unknown, locked } = inputsFromCsv(await file.text(), list.data);
    if (!body.length) { act.setError(tr('No matching employee codes in the file.', 'Aucun matricule correspondant dans le fichier.')); return; }
    if (await act.run(() => api(`${base}/payroll/inputs`, { method: 'PUT', body: { period, rows: body } }))) {
      setMsg([tr(`${body.length} rows imported for ${period}.`, `${body.length} lignes importées pour ${period}.`),
        unknown.length ? `${tr('Unknown codes skipped', 'Matricules inconnus ignorés')}: ${unknown.join(', ')}` : '',
        locked.length ? `${tr('Already approved, skipped', 'Déjà approuvés, ignorés')}: ${locked.join(', ')}` : ''].filter(Boolean).join(' '));
      await list.reload();
    }
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{tr('Payroll inputs', 'Saisies de paie')}</h1><p className="muted">{tr('Monthly absences, lateness, advances, bonuses and other deductions per employee', 'Absences, retards, avances, primes et autres retenues du mois par employé')}</p></div>
        {write && (
          <div className="row">
            <button className="secondary" onClick={() => list.data && downloadInputs(period, list.data)} disabled={!list.data}>⬇ {tr('Template', 'Modèle')}</button>
            <input ref={fileInput} type="file" accept=".csv,text/csv" hidden onChange={importFile} />
            <button className="secondary" onClick={() => fileInput.current?.click()} disabled={act.busy || !list.data}>⬆ {tr('Import Excel (CSV)', 'Importer Excel (CSV)')}</button>
            <button onClick={() => setEditing('new')}>＋ {tr('New input', 'Nouvelle saisie')}</button>
          </div>
        )}
      </div>
      <Card>
        <div className="row">
          <label>{tr('Year', 'Année')}<select value={year} onChange={(e) => setYear(Number(e.target.value))}>{[-2, -1, 0, 1].map((d) => now.getFullYear() + d).map((y) => <option key={y}>{y}</option>)}</select></label>
          <label>{tr('Month', 'Mois')}<select value={month} onChange={(e) => setMonth(Number(e.target.value))}>{MONTHS.map(([en, fr], i) => <option key={i} value={i + 1}>{locale === 'fr' ? fr : en}</option>)}</select></label>
          <label className="grow">{tr('Search', 'Rechercher')}<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍" /></label>
        </div>
      </Card>
      <ErrorText error={list.error || act.error} />
      {msg && <p className="ok">{msg}</p>}
      <Card>
        <div className="table-wrap">
          <table className="hr-table">
            <thead><tr>
              <th>{tr('Employee', 'Employé')}</th><th className="num">{tr('Absent days', 'Jours d’absence')}</th><th className="num">{tr('Late (min)', 'Retard (min)')}</th>
              <th className="num">{tr('Advance', 'Avance')}</th><th className="num">{tr('Bonus', 'Prime')}</th><th className="num">{tr('Other ded.', 'Autre ret.')}</th><th>{tr('Notes', 'Notes')}</th>{write && <th className="num">{tr('Actions', 'Actions')}</th>}
            </tr></thead>
            <tbody>{rows.map((r) => {
              const i = r.input;
              return (
                <tr key={r.employeeId} className={i ? '' : 'faded'}>
                  <td>{r.name}<div className="muted small">{r.code}{r.locked ? ` · ${tr('approved', 'approuvé')} 🔒` : ''}</div></td>
                  <td className="num">{n(i?.absentDays)}</td><td className="num">{n(i?.lateMinutes)}</td><td className="num">{n(i?.advance)}</td><td className="num">{n(i?.bonus)}</td>
                  <td className="num">{n(i?.otherDeduction)}</td><td className="small">{i?.notes ?? ''}</td>
                  {write && <td className="actions num">
                    {!r.locked && <button className="link" title={tr('Edit', 'Modifier')} onClick={() => setEditing(r)}>✎</button>}
                    {!r.locked && i && <button className="link danger" title={tr('Clear', 'Effacer')} onClick={() => reset(r)}>🗑</button>}
                  </td>}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </Card>
      {editing && list.data && <InputForm period={period} rows={list.data} row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void list.reload(); }} />}
    </>
  );
}

function InputForm({ period, rows, row, onClose, onSaved }: { period: string; rows: InputRow[]; row: InputRow | null; onClose: () => void; onSaved: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const [empId, setEmpId] = useState(row?.employeeId ?? '');
  const current = rows.find((r) => r.employeeId === empId) ?? null;
  const v = current ? inputBody(current) : null;
  const act = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body = { employeeId: empId, absentDays: f.absentDays || '0', lateMinutes: Number(f.lateMinutes || 0), advance: f.advance || '0', bonus: f.bonus || '0', otherDeduction: f.otherDeduction || '0', notes: f.notes || null };
    if (await act.run(() => api(`${base}/payroll/inputs`, { method: 'PUT', body: { period, rows: [body] } }))) onSaved();
  }
  return (
    <Modal title={`${row ? row.name : tr('New input', 'Nouvelle saisie')} — ${period}`} onClose={onClose}>
      <form onSubmit={submit} key={empId}>
        {!row && (
          <label>{tr('Employee', 'Employé')} *
            <select value={empId} onChange={(e) => setEmpId(e.target.value)} required>
              <option value="">—</option>
              {rows.filter((r) => !r.locked).map((r) => <option key={r.employeeId} value={r.employeeId}>{r.code} · {r.name}</option>)}
            </select>
          </label>
        )}
        <div className="grid2">
          <label>{tr('Absent days', 'Jours d’absence')}<input name="absentDays" inputMode="decimal" defaultValue={v?.absentDays ?? '0'} /></label>
          <label>{tr('Late (minutes)', 'Retard (minutes)')}<input name="lateMinutes" type="number" min={0} defaultValue={v?.lateMinutes ?? 0} /></label>
          <label>{tr('Advance', 'Avance')}<input name="advance" inputMode="decimal" defaultValue={v?.advance ?? '0'} /></label>
          <label>{tr('Bonus', 'Prime')}<input name="bonus" inputMode="decimal" defaultValue={v?.bonus ?? '0'} /></label>
          <label>{tr('Other deduction', 'Autre retenue')}<input name="otherDeduction" inputMode="decimal" defaultValue={v?.otherDeduction ?? '0'} /></label>
        </div>
        <label>{tr('Notes', 'Notes')}<input name="notes" maxLength={300} defaultValue={v?.notes ?? ''} /></label>
        <p className="muted small">{tr('Advances recorded in Salary advances are added here automatically.', 'Les avances enregistrées dans Avances sur salaire sont ajoutées ici automatiquement.')}</p>
        <ErrorText error={act.error} />
        <div className="row"><button disabled={act.busy || !empId}>{tr('Save', 'Enregistrer')}</button><button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button></div>
      </form>
    </Modal>
  );
}
