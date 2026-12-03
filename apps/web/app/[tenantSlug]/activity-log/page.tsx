'use client';
import { useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, CsvButton, ErrorText, RefSelect, useApi } from '@/components/ui';
import { today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Entry { kind: 'ATTENDANCE' | 'VISIT'; label: string; time: string; logType: 'IN' | 'OUT'; location: string | null; lat: number | null; lng: number | null; status: string | null }
interface Day { date: string; entries: Entry[] }
interface Log { employee: { id: string; code: string; name: string; position: string | null }; from: string; to: string; tz: string; days: Day[] }

const ddmmyyyy = (iso: string) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };
const LBL: Record<string, [string, string]> = {
  'Check-in': ['Check-in', 'Arrivée'], 'Check-out': ['Check-out', 'Départ'],
  'Break start': ['Break start', 'Début pause'], 'Break stop': ['Break stop', 'Fin pause'], Visit: ['Visit', 'Visite'],
};

export default function ActivityLogPage() {
  const { base } = useTenant();
  const { tr } = useI18n();
  const weekAgo = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
  const [employeeId, setEmployeeId] = useState('');
  const [from, setFrom] = useState(weekAgo);
  const [to, setTo] = useState(today());

  const ready = !!employeeId && from <= to;
  const qs = new URLSearchParams({ employeeId, from, to }).toString();
  const { data, error } = useApi<Log>(ready ? `${base}/field/activity-log?${qs}` : null);

  const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: data?.tz, hour: '2-digit', minute: '2-digit', hour12: false });
  const mapLink = (e: Entry) => (e.lat != null && e.lng != null ? `https://www.openstreetmap.org/?mlat=${e.lat}&mlon=${e.lng}#map=18/${e.lat}/${e.lng}` : null);
  const placeOf = (e: Entry) => e.location ?? (e.lat != null && e.lng != null ? `${e.lat.toFixed(5)}, ${e.lng.toFixed(5)}` : '—');

  const csvRows = (data?.days ?? []).flatMap((d) => d.entries.map((e) => [ddmmyyyy(d.date), e.label, hhmm(e.time), e.logType, placeOf(e), e.status ?? '']));

  return (
    <>
      <div className="page-head no-print">
        <h1>{tr('Activity log', 'Journal d’activité')}</h1>
        <div className="row">
          <RefSelect path={`${base}/r/employees/options`} value={employeeId} onChange={setEmployeeId} placeholder={tr('— select employee —', '— choisir un employé —')} />
          <label>{tr('From', 'Du')}<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>{tr('To', 'Au')}<input type="date" value={to} max={today()} onChange={(e) => setTo(e.target.value)} /></label>
          {data && data.days.length > 0 && (
            <>
              <CsvButton name={`activity-${data.employee.code}`} headers={['Date', 'Type', 'Time', 'Log Type', 'Location', 'Status']} rows={csvRows} />
              <button className="secondary" onClick={() => window.print()}>🖨 {tr('PDF', 'PDF')}</button>
            </>
          )}
        </div>
      </div>

      <ErrorText error={error} />

      {!employeeId && <Card><p className="muted">{tr('Choose an employee and a date range to see a day-by-day log.', 'Choisissez un employé et une période pour voir le journal jour par jour.')}</p></Card>}

      {data && (
        <>
          <h2 style={{ margin: '4px 0 12px' }}>{data.employee.name}{data.employee.position ? `, ${data.employee.position}` : ''} — {tr('Logs', 'Journaux')}</h2>
          {data.days.length === 0 && <Card><p className="muted">{tr('No activity in this period.', 'Aucune activité sur cette période.')}</p></Card>}
          {data.days.map((d) => (
            <div key={d.date} style={{ marginBottom: 14 }}><Card>
              <h3 style={{ marginTop: 0 }}>{tr('Date', 'Date')} : {ddmmyyyy(d.date)}</h3>
              <table>
                <thead><tr><th>{tr('Type', 'Type')}</th><th>{tr('Time', 'Heure')}</th><th>{tr('Log Type', 'Sens')}</th><th>{tr('Location', 'Lieu')}</th></tr></thead>
                <tbody>
                  {d.entries.map((e, i) => {
                    const link = mapLink(e);
                    return (
                      <tr key={i}>
                        <td>{e.kind === 'VISIT' ? '🏢 ' : ''}{tr((LBL[e.label] ?? [e.label, e.label])[0], (LBL[e.label] ?? [e.label, e.label])[1])}</td>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }}>{hhmm(e.time)}</td>
                        <td><Badge value={e.logType} /></td>
                        <td>{link ? <a href={link} target="_blank" rel="noreferrer">{placeOf(e)}</a> : placeOf(e)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card></div>
          ))}
        </>
      )}
    </>
  );
}
