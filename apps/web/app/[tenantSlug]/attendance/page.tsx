'use client';
import { useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, CsvButton, ErrorText, RefSelect, useApi } from '@/components/ui';
import { date, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function AttendancePage() {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const weekAgo = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
  const [from, setFrom] = useState(weekAgo);
  const [to, setTo] = useState(today());
  const [employeeId, setEmployeeId] = useState('');
  const qs = new URLSearchParams({ from, to: `${to}T23:59:59Z`, ...(employeeId && { employeeId }) }).toString();
  const { data, error } = useApi<{ events: any[]; days: any[] }>(`${base}/attendance?${qs}`);
  const hm = (m: number) => `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;

  return (
    <>
      <div className="page-head">
        <h1>{tr('Attendance', 'Présences')}</h1>
        <div className="row">
          <RefSelect path={`${base}/r/employees/options`} value={employeeId} onChange={setEmployeeId} placeholder={tr('All employees', 'Tous les employés')} />
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          {data && <CsvButton name="attendance" headers={['Employee', 'Day', 'Minutes', 'Late', 'Overtime minutes']}
            rows={data.days.map((d) => [d.employee, d.day, d.minutes, d.late ? 'yes' : '', d.overtimeMinutes])} />}
        </div>
      </div>
      <ErrorText error={error} />
      <Card title={tr('Daily summary', 'Synthèse journalière')}>
        <table>
          <thead><tr><th>{tr('Employee', 'Employé')}</th><th>{tr('Day', 'Jour')}</th><th className="num">{tr('Worked', 'Travaillé')}</th><th>{tr('Late', 'Retard')}</th><th className="num">{tr('Overtime', 'Heures sup.')}</th></tr></thead>
          <tbody>{data?.days.map((d) => (
            <tr key={`${d.employeeId}${d.day}`}><td>{d.employee}</td><td>{d.day}</td><td className="num">{hm(d.minutes)}</td><td>{d.late && <Badge value="LATE" />}</td><td className="num">{d.overtimeMinutes ? hm(d.overtimeMinutes) : ''}</td></tr>
          ))}</tbody>
        </table>
      </Card>
      <Card title={tr('Punch events (original, immutable)', 'Pointages (originaux, non modifiables)')}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{tr('Employee', 'Employé')}</th><th>{tr('Event', 'Événement')}</th><th>{tr('Device time', 'Heure appareil')}</th><th>{tr('Server time', 'Heure serveur')}</th><th>{tr('GPS', 'GPS')}</th><th>{tr('Check', 'Contrôle')}</th></tr></thead>
            <tbody>{data?.events.map((e) => (
              <tr key={e.id}>
                <td>{e.employee.code} · {e.employee.firstName} {e.employee.lastName}</td><td>{e.eventType.replace('_', ' ')}</td>
                <td>{date(e.eventTimestamp, locale, true)}</td><td>{date(e.serverTimestamp, locale, true)}</td>
                <td>{e.latitude != null ? <a href={`https://www.openstreetmap.org/?mlat=${e.latitude}&mlon=${e.longitude}#map=17/${e.latitude}/${e.longitude}`} target="_blank" rel="noreferrer">{Number(e.latitude).toFixed(5)}, {Number(e.longitude).toFixed(5)}</a> : '—'}{e.gpsAccuracy != null && ` ±${Math.round(e.gpsAccuracy)} m`}</td>
                <td><Badge value={e.validationStatus} />{e.captureMode === 'SYNCED' && <Badge value="SYNCED" />}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
