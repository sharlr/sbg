'use client';
import { useState } from 'react';
import { mapLink, TRIP_PURPOSES, tripPurpose } from '@/components/Trips';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, Empty, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const minutes = (a: string, b: string | null) => (b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000) : null);

/** Out-of-office trips during work hours: buying materials, prospecting, site surveys… */
export default function TripsPage() {
  const { base, can } = useTenant();
  const { tr, locale } = useI18n();
  const review = can('visits.manage') || can('attendance.manage');
  const [f, setF] = useState({ status: review ? 'SUBMITTED' : '', purpose: '', employeeId: '', from: '', to: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const list = useApi<any[]>(`${base}/trips${qs ? `?${qs}` : ''}`);
  const emps = useApi<{ id: string; label: string }[]>(review && can('employees.read') ? `${base}/r/employees/options` : null);
  const act = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const spent = (list.data ?? []).reduce((s, t) => s + Number(t.amountSpent ?? 0), 0);
  const dur = (m: number | null) => (m == null ? '—' : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`);

  async function decide(t: any, decision: 'approve' | 'reject') {
    const note = decision === 'reject' ? prompt(tr('Reason for rejecting', 'Motif du refus')) : undefined;
    if (note === null) return;
    if (await act.run(() => api(`${base}/trips/${t.id}/${decision}`, { method: 'POST', body: note ? { note } : {} }))) await list.reload();
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{tr('Out-of-office trips', 'Sorties hors bureau')}</h1>
          <p className="muted">{tr('Buying materials, prospecting, site surveys and errands during work hours. Employees start and end them from “My work (mobile)”.', 'Achats, prospection, visites de site et courses pendant les heures de travail. Les employés les démarrent et terminent depuis « Mon travail (mobile) ».')}</p></div>
      </div>
      <Card>
        <div className="row">
          <label>{tr('Status', 'Statut')}<select value={f.status} onChange={set('status')}><option value="">{tr('All', 'Tous')}</option>{['IN_PROGRESS', 'SUBMITTED', 'APPROVED', 'REJECTED'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></label>
          <label>{tr('Purpose', 'Motif')}<select value={f.purpose} onChange={set('purpose')}><option value="">{tr('All', 'Tous')}</option>{TRIP_PURPOSES.map(([c, en, fr]) => <option key={c} value={c}>{tr(en, fr)}</option>)}</select></label>
          {emps.data && <label>{tr('Employee', 'Employé')}<select value={f.employeeId} onChange={set('employeeId')}><option value="">{tr('All', 'Tous')}</option>{emps.data.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}</select></label>}
          <label>{tr('From', 'Du')}<input type="date" value={f.from} onChange={set('from')} /></label>
          <label>{tr('To', 'Au')}<input type="date" value={f.to} onChange={set('to')} /></label>
          <span className="grow" />
          <span>{tr('Spent', 'Dépensé')}: <strong>{num(spent, locale)}</strong></span>
        </div>
      </Card>
      <ErrorText error={list.error || act.error} />
      <Card>
        {list.data && !list.data.length ? <Empty /> : (
          <div className="table-wrap"><table className="hr-table">
            <thead><tr>
              <th>{tr('Trip', 'Sortie')}</th><th>{tr('Employee', 'Employé')}</th><th>{tr('Purpose', 'Motif')}</th><th>{tr('Where / who', 'Où / qui')}</th>
              <th>{tr('Out → back', 'Départ → retour')}</th><th className="num">{tr('Duration', 'Durée')}</th><th>{tr('Outcome', 'Résultat')}</th><th className="num">{tr('Spent', 'Dépensé')}</th><th>{tr('Status', 'Statut')}</th>{review && <th />}
            </tr></thead>
            <tbody>{list.data?.map((t) => (
              <tr key={t.id}>
                <td>{t.number}{t.captureMode === 'MANUAL' && <div><Badge value="MANUAL" /></div>}</td>
                <td>{t.employee.firstName} {t.employee.lastName}</td>
                <td>{tripPurpose(t.purpose, locale)}</td>
                <td>{t.destination}{(t.contactName || t.contactPhone) && <div className="muted small">{[t.contactName, t.contactPhone].filter(Boolean).join(' · ')}</div>}{t.plan && <div className="small pre-wrap">{t.plan}</div>}</td>
                <td className="small">
                  {date(t.startAt, locale, true)}{t.startLat != null && <> <a href={mapLink(t.startLat, t.startLng)} target="_blank" rel="noreferrer" title="GPS">📍</a></>}
                  <br />{t.endAt ? date(t.endAt, locale, true) : '…'}{t.endLat != null && <> <a href={mapLink(t.endLat, t.endLng)} target="_blank" rel="noreferrer" title="GPS">📍</a></>}
                </td>
                <td className="num">{dur(minutes(t.startAt, t.endAt))}</td>
                <td className="small pre-wrap">{t.outcome ?? ''}{t.reviewNote && <div className="muted">↳ {t.reviewNote}</div>}</td>
                <td className="num">{t.amountSpent != null ? num(t.amountSpent, locale) : ''}</td>
                <td><Badge value={t.status} /></td>
                {review && <td className="actions">{t.status === 'SUBMITTED' && <>
                  <button className="link" onClick={() => decide(t, 'approve')}>{tr('Approve', 'Approuver')}</button>
                  <button className="link danger" onClick={() => decide(t, 'reject')}>{tr('Reject', 'Refuser')}</button>
                </>}</td>}
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
