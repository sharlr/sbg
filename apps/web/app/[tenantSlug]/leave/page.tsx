'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { ResourcePage } from '@/components/ResourcePage';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, CsvButton, Empty, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Settings { weekendDays: number[]; types: { code: string; name: string; tracksBalance: boolean; paid: boolean }[]; canApprove: boolean; myEmployee: { id: string; firstName: string; lastName: string } | null }
interface Balance { employee: { id: string; code: string; name: string }; types: { code: string; name: string; entitled: number; carried: number; taken: number; pending: number; remaining: number; custom: boolean }[] }
interface Req { id: string; employeeId: string; leaveType: string; startDate: string; endDate: string; days: string | null; halfDay: boolean; reason: string | null; status: string; decisionNote: string | null; employee: { firstName: string; lastName: string; code: string } }

const WEEKDAYS: [number, string, string][] = [[1, 'Mon', 'Lun'], [2, 'Tue', 'Mar'], [3, 'Wed', 'Mer'], [4, 'Thu', 'Jeu'], [5, 'Fri', 'Ven'], [6, 'Sat', 'Sam'], [7, 'Sun', 'Dim']];
const fmtDays = (n: number | string | null) => { const v = Number(n ?? 0); return Number.isInteger(v) ? String(v) : v.toFixed(1); };

export default function LeavePage() {
  const { base } = useTenant();
  const { tr } = useI18n();
  const settings = useApi<Settings>(`${base}/leave/settings`);
  const s = settings.data;
  const [tab, setTab] = useState('mine');
  if (!s) return <ErrorText error={settings.error} />;
  const tabs: [string, string][] = [
    ...(s.myEmployee ? [['mine', tr('My leave', 'Mes congés')]] as [string, string][] : []),
    ...(s.canApprove ? [['requests', tr('Requests', 'Demandes')], ['balances', tr('Balances', 'Soldes')], ['calendar', tr('Who is away', 'Absences')], ['settings', tr('Settings', 'Paramètres')]] as [string, string][] : []),
  ];
  const current = tabs.some((t) => t[0] === tab) ? tab : tabs[0]?.[0];
  return (
    <>
      <div className="page-head"><h1>{tr('Leave', 'Congés')}</h1></div>
      {!tabs.length && <Card><Empty>{tr('Your login is not linked to an employee record yet. Ask HR to link it (Employees → User).', 'Votre compte n’est pas encore lié à une fiche employé. Demandez aux RH de le lier (Employés → Utilisateur).')}</Empty></Card>}
      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={current === k} className={`tab ${current === k ? 'on' : ''}`} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {current === 'mine' && <MyLeave s={s} />}
      {current === 'requests' && <Requests s={s} />}
      {current === 'balances' && <Balances s={s} />}
      {current === 'calendar' && <Away />}
      {current === 'settings' && <LeaveSettings s={s} onSaved={settings.reload} />}
    </>
  );
}

function BalanceCards({ b }: { b?: Balance }) {
  const { tr } = useI18n();
  if (!b) return null;
  return (
    <div className="stat-row">
      {b.types.map((t) => (
        <div key={t.code} className="stat gold">
          <div className="stat-label">{t.name}</div>
          <div className="stat-value">{fmtDays(t.remaining)} <span className="muted small">{tr('days left', 'jours restants')}</span></div>
          <div className="muted small">{tr(`${fmtDays(t.entitled)} entitled + ${fmtDays(t.carried)} carried over − ${fmtDays(t.taken)} taken`, `${fmtDays(t.entitled)} acquis + ${fmtDays(t.carried)} reportés − ${fmtDays(t.taken)} pris`)}{t.pending > 0 && tr(` · ${fmtDays(t.pending)} pending`, ` · ${fmtDays(t.pending)} en attente`)}</div>
        </div>
      ))}
    </div>
  );
}

function RequestTable({ rows, onChanged, approver }: { rows: Req[]; onChanged: () => void; approver: boolean }) {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const act = useAction();
  async function decide(r: Req, action: string) {
    const note = action === 'approve' ? '' : prompt(action === 'reject' ? tr('Reason for refusing (optional):', 'Motif du refus (facultatif) :') : tr('Cancel this leave? Reason (optional):', 'Annuler ce congé ? Motif (facultatif) :'));
    if (note === null) return;
    if (await act.run(() => api(`${base}/leave/requests/${r.id}/${action}`, { method: 'POST', body: note ? { note } : {} }))) onChanged();
  }
  if (!rows.length) return <Empty />;
  return (
    <>
      <ErrorText error={act.error} />
      <div className="table-wrap">
        <table>
          <thead><tr>{approver && <th>{tr('Employee', 'Employé')}</th>}<th>{tr('Type', 'Type')}</th><th>{tr('From', 'Du')}</th><th>{tr('To', 'Au')}</th><th className="num">{tr('Days', 'Jours')}</th><th>{tr('Reason', 'Motif')}</th><th>{tr('Status', 'Statut')}</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              {approver && <td>{r.employee.firstName} {r.employee.lastName}</td>}
              <td>{r.leaveType}</td><td className="nowrap">{date(r.startDate, locale)}</td><td className="nowrap">{date(r.endDate, locale)}</td>
              <td className="num">{fmtDays(r.days)}{r.halfDay && ' (½)'}</td>
              <td>{r.reason ?? ''}{r.decisionNote && <div className="muted small">↳ {r.decisionNote}</div>}</td>
              <td><Badge value={r.status} /></td>
              <td className="actions">
                {approver && r.status === 'PENDING' && <button className="link" onClick={() => decide(r, 'approve')}>✓ {tr('Approve', 'Approuver')}</button>}
                {approver && r.status === 'PENDING' && <button className="link danger" onClick={() => decide(r, 'reject')}>{tr('Refuse', 'Refuser')}</button>}
                {(r.status === 'PENDING' || (approver && r.status === 'APPROVED')) && <button className="link" onClick={() => decide(r, 'cancel')}>{tr('Cancel', 'Annuler')}</button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function MyLeave({ s }: { s: Settings }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const year = new Date().getFullYear();
  const bal = useApi<Balance[]>(`${base}/leave/balances?year=${year}`);
  const reqs = useApi<Req[]>(`${base}/leave/requests`);
  const [asking, setAsking] = useState(false);
  const mine = bal.data?.find((b) => b.employee.id === s.myEmployee?.id);
  return (
    <>
      <div className="row spread"><h2>{tr(`My balance ${year}`, `Mon solde ${year}`)}</h2><button onClick={() => setAsking(true)}>+ {tr('Request leave', 'Demander un congé')}</button></div>
      <BalanceCards b={mine} />
      <Card title={tr('My requests', 'Mes demandes')}><ErrorText error={reqs.error} />{reqs.data && <RequestTable rows={reqs.data} approver={false} onChanged={() => { void reqs.reload(); void bal.reload(); }} />}</Card>
      {asking && <RequestForm s={s} employeeId={s.myEmployee!.id} onClose={() => setAsking(false)} onDone={() => { setAsking(false); void reqs.reload(); void bal.reload(); }} />}
    </>
  );
}

function Requests({ s }: { s: Settings }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const [status, setStatus] = useState('PENDING');
  const reqs = useApi<Req[]>(`${base}/leave/requests${status ? `?status=${status}` : ''}`);
  const people = useApi<{ id: string; label: string }[]>(`${base}/tasks/people`);
  const [forWho, setForWho] = useState<string | null>(null);
  return (
    <>
      <Card>
        <div className="filters">
          <label>{tr('Status', 'Statut')}
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="PENDING">{tr('Waiting for approval', 'En attente')}</option><option value="APPROVED">{tr('Approved', 'Approuvées')}</option>
              <option value="REJECTED">{tr('Refused', 'Refusées')}</option><option value="CANCELLED">{tr('Cancelled', 'Annulées')}</option><option value="">{tr('All', 'Toutes')}</option>
            </select>
          </label>
          <label>{tr('Record leave for', 'Saisir un congé pour')}
            <select value="" onChange={(e) => e.target.value && setForWho(e.target.value)}>
              <option value="">{tr('— employee —', '— employé —')}</option>
              {people.data?.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
        </div>
      </Card>
      <Card><ErrorText error={reqs.error} />{reqs.data && <RequestTable rows={reqs.data} approver onChanged={reqs.reload} />}</Card>
      {forWho && <RequestForm s={s} employeeId={forWho} onClose={() => setForWho(null)} onDone={() => { setForWho(null); void reqs.reload(); }} />}
    </>
  );
}

function RequestForm({ s, employeeId, onClose, onDone }: { s: Settings; employeeId: string; onClose: () => void; onDone: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [half, setHalf] = useState(false);
  const [days, setDays] = useState<number | null>(null);
  const act = useAction();
  useEffect(() => {
    if (!start || !end || end < start) { setDays(null); return; }
    api<{ days: number }>(`${base}/leave/count?start=${start}&end=${end}&halfDay=${half && start === end}`).then((r) => setDays(r.days)).catch(() => setDays(null));
  }, [base, start, end, half]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const ok = await act.run(() => api(`${base}/leave/requests`, {
      method: 'POST', body: { employeeId, leaveType: f.leaveType, startDate: start, endDate: end, halfDay: half && start === end, ...(f.reason && { reason: f.reason }) },
    }));
    if (ok) onDone();
  }
  return (
    <Modal title={tr('Leave request', 'Demande de congé')} onClose={onClose}>
      <form onSubmit={submit}>
        <label>{tr('Type', 'Type')}<select name="leaveType" defaultValue="ANNUAL">{s.types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></label>
        <div className="grid2">
          <label>{tr('First day', 'Premier jour')} *<input type="date" value={start} onChange={(e) => { setStart(e.target.value); if (!end || end < e.target.value) setEnd(e.target.value); }} required /></label>
          <label>{tr('Last day', 'Dernier jour')} *<input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} required /></label>
        </div>
        {start && start === end && <label className="check"><input type="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} /> {tr('Half day', 'Demi-journée')}</label>}
        {days !== null && <p className={days > 0 ? 'ok' : 'warn'}>{days > 0 ? tr(`${fmtDays(days)} working day(s)`, `${fmtDays(days)} jour(s) ouvré(s)`) : tr('No working day in this period', 'Aucun jour ouvré sur cette période')}</p>}
        <label>{tr('Reason', 'Motif')}<textarea name="reason" rows={2} maxLength={1000} /></label>
        <p className="muted small">{tr('Weekly rest days and public holidays are not counted.', 'Les jours de repos hebdomadaire et les jours fériés ne sont pas décomptés.')}</p>
        <ErrorText error={act.error} />
        <div className="row end"><button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button><button disabled={act.busy || !days}>{tr('Submit', 'Envoyer')}</button></div>
      </form>
    </Modal>
  );
}

function Balances({ s }: { s: Settings }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const [year, setYear] = useState(new Date().getFullYear());
  const bal = useApi<Balance[]>(`${base}/leave/balances?year=${year}`);
  const [editing, setEditing] = useState<{ b: Balance; t: Balance['types'][0] } | null>(null);
  const act = useAction();
  const types = bal.data?.[0]?.types ?? [];
  async function carry() {
    if (!confirm(tr(`Carry unused ${year} days over to ${year + 1} for every employee (within each type’s limit)?`, `Reporter les jours non pris de ${year} sur ${year + 1} pour tous les employés (dans la limite de chaque type) ?`))) return;
    const r = await act.run(() => api<{ updated: number }>(`${base}/leave/carry-over`, { method: 'POST', body: { year } }));
    if (r) alert(tr(`${r.updated} balance(s) carried over to ${year + 1}.`, `${r.updated} solde(s) reporté(s) sur ${year + 1}.`));
  }
  return (
    <>
      <Card>
        <div className="row">
          <label>{tr('Year', 'Année')}<input type="number" className="qty" value={year} min={2000} max={2100} onChange={(e) => setYear(Number(e.target.value))} /></label>
          <button className="secondary" onClick={carry} disabled={act.busy}>{tr(`Carry over to ${year + 1}`, `Reporter sur ${year + 1}`)}</button>
          {bal.data && <CsvButton name={`leave-balances-${year}`} headers={['Employee', ...types.flatMap((t) => [`${t.code} entitled`, `${t.code} carried`, `${t.code} taken`, `${t.code} remaining`])]}
            rows={bal.data.map((b) => [b.employee.name, ...b.types.flatMap((t) => [t.entitled, t.carried, t.taken, t.remaining])])} />}
        </div>
        <p className="muted small">{tr('Entitlements default to the leave type’s days per year, pro-rated from the hire date. Click a figure to set a specific entitlement.', 'Par défaut, les droits suivent les jours par an du type de congé, au prorata de la date d’embauche. Cliquez sur un chiffre pour définir un droit spécifique.')}</p>
      </Card>
      <ErrorText error={bal.error || act.error} />
      <Card>
        {bal.data && !bal.data.length ? <Empty /> : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th rowSpan={2}>{tr('Employee', 'Employé')}</th>{types.map((t) => <th key={t.code} colSpan={4} className="center">{t.name}</th>)}</tr>
                <tr>{types.map((t) => [<th key={`${t.code}e`} className="num">{tr('Entitled', 'Acquis')}</th>, <th key={`${t.code}c`} className="num">{tr('Carried', 'Reportés')}</th>, <th key={`${t.code}t`} className="num">{tr('Taken', 'Pris')}</th>, <th key={`${t.code}r`} className="num">{tr('Left', 'Restant')}</th>])}</tr>
              </thead>
              <tbody>{bal.data?.map((b) => (
                <tr key={b.employee.id}>
                  <td>{b.employee.name}</td>
                  {b.types.map((t) => [
                    <td key={`${t.code}e`} className="num"><button className="link" onClick={() => setEditing({ b, t })}>{fmtDays(t.entitled)}{t.custom ? '*' : ''}</button></td>,
                    <td key={`${t.code}c`} className="num">{fmtDays(t.carried)}</td>,
                    <td key={`${t.code}t`} className="num">{fmtDays(t.taken)}{t.pending > 0 && <div className="muted small">+{fmtDays(t.pending)} {tr('pending', 'att.')}</div>}</td>,
                    <td key={`${t.code}r`} className={`num ${t.remaining < 0 ? 'bad-text' : ''}`}><b>{fmtDays(t.remaining)}</b></td>,
                  ])}
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <EntitlementForm year={year} b={editing.b} t={editing.t} onClose={() => setEditing(null)} onDone={() => { setEditing(null); void bal.reload(); }} />}
    </>
  );
}

function EntitlementForm({ year, b, t, onClose, onDone }: { year: number; b: Balance; t: Balance['types'][0]; onClose: () => void; onDone: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const act = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (await act.run(() => api(`${base}/leave/entitlements`, { method: 'PUT', body: { employeeId: b.employee.id, year, leaveType: t.code, days: f.days, carriedOver: f.carriedOver || '0', ...(f.note && { note: f.note }) } }))) onDone();
  }
  return (
    <Modal title={`${b.employee.name} · ${t.name} ${year}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="grid2">
          <label>{tr('Days entitled', 'Jours acquis')}<input name="days" inputMode="decimal" defaultValue={t.entitled} required /></label>
          <label>{tr('Carried over', 'Reportés')}<input name="carriedOver" inputMode="decimal" defaultValue={t.carried} /></label>
        </div>
        <label>{tr('Note', 'Note')}<input name="note" maxLength={300} /></label>
        <ErrorText error={act.error} />
        <div className="row end"><button disabled={act.busy}>{tr('Save', 'Enregistrer')}</button></div>
      </form>
    </Modal>
  );
}

function Away() {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const reqs = useApi<Req[]>(`${base}/leave/requests?month=${month}`);
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const rows = (reqs.data ?? []).filter((r) => r.status === 'APPROVED' || r.status === 'PENDING');
  const people = [...new Map(rows.map((r) => [r.employeeId, `${r.employee.firstName} ${r.employee.lastName}`])).entries()];
  const off = (empId: string, d: number) => {
    const iso = `${month}-${String(d).padStart(2, '0')}`;
    return rows.find((r) => r.employeeId === empId && r.startDate.slice(0, 10) <= iso && r.endDate.slice(0, 10) >= iso);
  };
  return (
    <Card title={<label className="row">{tr('Month', 'Mois')}<input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>}>
      <ErrorText error={reqs.error} />
      {reqs.data && !people.length ? <Empty>{tr('Nobody is away this month.', 'Personne n’est absent ce mois-ci.')}</Empty> : (
        <div className="table-wrap">
          <table className="away">
            <thead><tr><th>{tr('Employee', 'Employé')}</th>{Array.from({ length: days }, (_, i) => {
              const wd = new Date(Date.UTC(y, m - 1, i + 1)).toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'narrow', timeZone: 'UTC' });
              return <th key={i} className="center">{wd}<br />{i + 1}</th>;
            })}</tr></thead>
            <tbody>{people.map(([empId, name]) => (
              <tr key={empId}><td className="nowrap">{name}</td>{Array.from({ length: days }, (_, i) => {
                const r = off(empId, i + 1);
                return <td key={i} className={r ? `away-${r.status}` : ''} title={r ? `${r.leaveType} · ${r.status}` : ''}>{r ? (r.leaveType === 'ANNUAL' ? '●' : r.leaveType[0]) : ''}</td>;
              })}</tr>
            ))}</tbody>
          </table>
          <p className="muted small">● {tr('annual leave', 'congé annuel')} · {tr('letters: other types (S = sick, U = unpaid…)', 'lettres : autres types (S = maladie, U = sans solde…)')} · {tr('light = waiting for approval', 'clair = en attente')}</p>
        </div>
      )}
    </Card>
  );
}

function LeaveSettings({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const [weekend, setWeekend] = useState<Set<number>>(new Set(s.weekendDays));
  const act = useAction();
  const dirty = [...weekend].sort().join() !== [...s.weekendDays].sort().join();
  const flip = (d: number) => { const n = new Set(weekend); if (n.has(d)) n.delete(d); else n.add(d); setWeekend(n); };
  async function save() {
    if (await act.run(() => api(`${base}/leave/settings`, { method: 'PUT', body: { weekendDays: [...weekend] } }))) onSaved();
  }
  return (
    <>
      <Card title={tr('Weekly rest days (not counted as leave)', 'Repos hebdomadaire (non décompté)')}>
        <div className="chips pick">
          {WEEKDAYS.map(([d, en, fr]) => <button type="button" key={d} className={`chip ${weekend.has(d) ? 'on' : ''}`} onClick={() => flip(d)}>{weekend.has(d) ? '✓ ' : ''}{locale === 'fr' ? fr : en}</button>)}
        </div>
        <ErrorText error={act.error} />
        {dirty && <button onClick={save} disabled={act.busy}>{tr('Save', 'Enregistrer')}</button>}
      </Card>
      <ResourcePage resource="leave-types" embedded />
      <ResourcePage resource="public-holidays" embedded />
    </>
  );
}
