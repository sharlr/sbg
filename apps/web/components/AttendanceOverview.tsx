'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useTenant } from './TenantShell';
import { ErrorText, useApi } from './ui';
import { num, time as fmtTime } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Today { employeeId: string; code: string; name: string; branch: string | null; workStart: string; workEnd: string; status: string; firstIn: string | null; late: boolean; hours: number }
interface Row { employeeId: string; code: string; name: string; branch: string | null; scheduledDays: number; daysPresent: number; leaveDays: number; absentDays: number; lateDays: number; hours: number; expectedHours: number; overtimeHours: number }

const STATUS: Record<string, [string, string, string]> = {
  NOT_PUNCHED: ['Not punched', 'Non pointé', 'bad'], PRESENT: ['Present', 'Présent', 'good'], LEFT: ['Left for the day', 'Parti', 'good'],
  NOT_YET: ['Shift not started', 'Pas encore commencé', 'muted'], ON_LEAVE: ['On leave', 'En congé', 'info'], DAY_OFF: ['Day off', 'Repos', 'muted'],
  ON_TASK: ['Freelancer · on a task', 'Freelance · en mission', 'good'], NO_TASK: ['Freelancer · no task today', 'Freelance · pas de mission', 'muted'],
};

/** Dashboard: today's attendance (who has not punched) and present / absent / hours per employee for the chosen range. */
export function AttendanceOverview({ from, to }: { from: string; to: string }) {
  const { base, href } = useTenant();
  const { tr, locale } = useI18n();
  const { data, error } = useApi<{ today: string; totals: any; todayList: Today[]; rows: Row[] }>(`${base}/attendance/overview?from=${from}&to=${to}`);
  const [all, setAll] = useState(false);
  if (!data) return <ErrorText error={error} />;
  const t = data.totals;
  const time = (v: string | null) => (v ? fmtTime(v) : '');
  const order = ['NOT_PUNCHED', 'PRESENT', 'LEFT', 'ON_TASK', 'NOT_YET', 'ON_LEAVE', 'DAY_OFF', 'NO_TASK'];
  const list = [...data.todayList].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.name.localeCompare(b.name));
  const shown = all ? list : list.filter((x) => x.status === 'NOT_PUNCHED');

  return (
    <>
      <div className="section-head"><h2>{tr('Attendance', 'Présences')}</h2><p className="muted">{tr('Today and the selected period, using each employee’s own working hours and weekend', 'Aujourd’hui et la période choisie, selon les horaires et le repos de chaque employé')}</p></div>
      <div className="att-grid">
        <section className="card">
          <div className="card-head"><h2>{tr('Today', 'Aujourd’hui')}</h2><button className="link" onClick={() => setAll(!all)}>{all ? tr('Only not punched', 'Seulement non pointés') : tr('Show everyone', 'Afficher tout le monde')}</button></div>
          <div className="att-kpis">
            <div className="att-kpi bad"><strong>{t.notPunched}</strong>{tr('Not punched', 'Non pointés')}</div>
            <div className="att-kpi good"><strong>{t.present}</strong>{tr('Present', 'Présents')}</div>
            <div className="att-kpi"><strong>{t.lateToday}</strong>{tr('Late', 'En retard')}</div>
            <div className="att-kpi"><strong>{t.onLeave}</strong>{tr('On leave', 'En congé')}</div>
            <div className="att-kpi"><strong>{t.dayOff + t.notYet + data.todayList.filter((x) => x.status === 'NO_TASK').length}</strong>{tr('Off / not started', 'Repos / pas commencé')}</div>
          </div>
          {shown.length ? (
            <ul className="att-list">{shown.map((x) => {
              const [en, fr, cls] = STATUS[x.status] ?? [x.status, x.status, ''];
              return (
                <li key={x.employeeId}>
                  <span><strong>{x.name}</strong> <span className="muted small">{x.code}{x.branch ? ` · ${x.branch}` : ''} · {x.workStart}–{x.workEnd}</span></span>
                  <span className={`att-tag ${cls}`}>{tr(en, fr)}{x.firstIn && ` · ${time(x.firstIn)}`}{x.late && ` · ${tr('late', 'retard')}`}</span>
                </li>
              );
            })}</ul>
          ) : <p className="ok">✓ {tr('Everyone expected at work has punched in.', 'Toutes les personnes attendues ont pointé.')}</p>}
        </section>
        <section className="card">
          <div className="card-head"><h2>{tr('Selected period', 'Période choisie')}</h2><Link href={href('attendance')}>{tr('Details', 'Détails')} →</Link></div>
          <div className="att-kpis">
            <div className="att-kpi good"><strong>{t.rangePresentDays}</strong>{tr('Days present', 'Jours présents')}</div>
            <div className="att-kpi bad"><strong>{t.rangeAbsentDays}</strong>{tr('Days absent', 'Jours d’absence')}</div>
            <div className="att-kpi"><strong>{num(t.rangeHours, locale)}</strong>{tr('Hours worked', 'Heures travaillées')}</div>
          </div>
          <div className="table-wrap"><table className="hr-table">
            <thead><tr>
              <th>{tr('Employee', 'Employé')}</th><th className="num">{tr('Present', 'Présent')}</th><th className="num">{tr('Absent', 'Absent')}</th><th className="num">{tr('Leave', 'Congé')}</th>
              <th className="num">{tr('Late', 'Retards')}</th><th className="num">{tr('Hours', 'Heures')}</th><th className="num">{tr('Expected', 'Attendues')}</th>
            </tr></thead>
            <tbody>{data.rows.map((r) => (
              <tr key={r.employeeId}>
                <td>{r.name}<div className="muted small">{r.code}</div></td>
                <td className="num">{r.daysPresent} <span className="muted small">/ {r.scheduledDays}</span></td>
                <td className={`num ${r.absentDays ? 'error' : ''}`}>{r.absentDays}</td><td className="num">{r.leaveDays}</td>
                <td className={`num ${r.lateDays ? 'warn-text' : ''}`}>{r.lateDays}</td>
                <td className="num"><strong>{num(r.hours, locale)}</strong>{r.overtimeHours > 0 && <div className="muted small">+{num(r.overtimeHours, locale)} {tr('OT', 'HS')}</div>}</td>
                <td className="num">{num(r.expectedHours, locale)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      </div>
    </>
  );
}
