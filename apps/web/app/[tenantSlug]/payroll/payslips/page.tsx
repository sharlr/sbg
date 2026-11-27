'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { DeclarationTag } from '@/components/Payroll';
import { useTenant } from '@/components/TenantShell';
import { Card, Empty, ErrorText, useApi } from '@/components/ui';
import { num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function PayslipsPage() {
  const { base, href } = useTenant();
  const { tr, locale } = useI18n();
  const now = new Date();
  const [year, setYear] = useState(String(now.getFullYear()));
  const [month, setMonth] = useState(String(now.getMonth() + 1).padStart(2, '0'));
  const [branch, setBranch] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [asc, setAsc] = useState(false);
  const period = month ? `${year}-${month}` : year;
  const list = useApi<any[]>(/^\d{4}$/.test(year) ? `${base}/payroll/payslips?period=${period}${branch ? `&branchId=${branch}` : ''}` : null);
  const branches = useApi<{ id: string; label: string }[]>(`${base}/r/branches/options`);
  const n = (v: unknown) => num(v ?? 0, locale);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const r = (list.data ?? []).filter((p) => !s || `${p.employee.code} ${p.employee.firstName} ${p.employee.lastName}`.toLowerCase().includes(s));
    return asc ? [...r].reverse() : r;
  }, [list.data, q, asc]);
  const allPicked = rows.length > 0 && rows.every((p) => picked.has(p.id));
  const toggle = (id: string) => setPicked((s) => { const x = new Set(s); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const ids = rows.filter((p) => picked.has(p.id)).map((p) => p.id).join(',');
  const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));

  return (
    <>
      <div className="page-head">
        <div><h1>{tr('Payslips', 'Bulletins de paie')}</h1><p className="muted">{tr('All generated payslips — tick the ones to print.', 'Tous les bulletins générés — cochez ceux à imprimer.')}</p></div>
        <div className="row">
          {ids ? <Link className="button" href={href(`payroll/print?ids=${ids}`)}>🖨 {tr('Print', 'Imprimer')}</Link> : <button disabled>🖨 {tr('Print', 'Imprimer')}</button>}
          {ids ? <Link className="button secondary" href={href(`payroll/print?ids=${ids}&mode=envelopes`)}>✉ {tr('Envelopes', 'Enveloppes')}</Link> : <button className="secondary" disabled>✉ {tr('Envelopes', 'Enveloppes')}</button>}
        </div>
      </div>
      <Card>
        <div className="grid4">
          <label>{tr('Year', 'Année')}<input value={year} onChange={(e) => { setYear(e.target.value); setPicked(new Set()); }} inputMode="numeric" maxLength={4} /></label>
          <label>{tr('Month', 'Mois')}
            <select value={month} onChange={(e) => { setMonth(e.target.value); setPicked(new Set()); }}>
              <option value="">{tr('All', 'Tous')}</option>{months.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label>{tr('Branch', 'Agence')}
            <select value={branch} onChange={(e) => { setBranch(e.target.value); setPicked(new Set()); }}>
              <option value="">{tr('All branches', 'Toutes les agences')}</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
            </select>
          </label>
          <label>{tr('Search', 'Rechercher')}<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍" /></label>
        </div>
      </Card>
      <ErrorText error={list.error} />
      <Card>
        {list.data && !rows.length ? <Empty>{tr('No payslips for this selection.', 'Aucun bulletin pour cette sélection.')}</Empty> : (
          <div className="table-wrap">
            <table className="hr-table">
              <thead><tr>
                <th><input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((p) => p.id)))} aria-label={tr('Select all', 'Tout sélectionner')} /></th>
                <th><button className="link sort" onClick={() => setAsc(!asc)}>{tr('Period', 'Période')} {asc ? '▲' : '▼'}</button></th>
                <th>{tr('Employee', 'Employé')}</th><th>{tr('ID', 'Matricule')}</th><th>{tr('Branch', 'Agence')}</th><th>{tr('Declaration', 'Déclaration')}</th>
                <th className="num">{tr('Gross', 'Brut')}</th><th className="num">{tr('Net', 'Net')}</th><th className="num">{tr('Net + bonus', 'Net + prime')}</th><th />
              </tr></thead>
              <tbody>{rows.map((p) => (
                <tr key={p.id} className={picked.has(p.id) ? 'highlight' : ''}>
                  <td><input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} /></td>
                  <td>{p.run.period}</td><td>{p.employee.firstName} {p.employee.lastName}</td><td>{p.employee.code}</td><td>{p.branch?.name ?? '—'}</td>
                  <td><DeclarationTag value={p.declaration} short /></td>
                  <td className="num">{n(p.gross)}</td><td className={`num ${Number(p.net) < 0 ? 'neg' : ''}`}>{n(p.net)}</td><td className="num"><strong>{n(p.netBonus)}</strong></td>
                  <td className="actions"><Link href={href(`payroll/print?ids=${p.id}`)} title={tr('Print', 'Imprimer')}>🖨</Link></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {picked.size > 0 && <p className="muted small">{picked.size} {tr('selected', 'sélectionné(s)')}</p>}
      </Card>
    </>
  );
}
