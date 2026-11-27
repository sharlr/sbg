'use client';
import { useState, type FormEvent } from 'react';
import { useTenant } from './TenantShell';
import { ErrorText, Modal, useAction } from './ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

// ISO weekdays: 1 = Monday … 7 = Sunday.
export const WEEKDAYS: [number, string, string][] = [[1, 'Mon', 'Lun'], [2, 'Tue', 'Mar'], [3, 'Wed', 'Mer'], [4, 'Thu', 'Jeu'], [5, 'Fri', 'Ven'], [6, 'Sat', 'Sam'], [7, 'Sun', 'Dim']];

export function scheduleLabel(e: { workStart?: string; workEnd?: string; weekendDays?: number[] }, locale: string) {
  if (!e.workStart) return '—';
  const off = (e.weekendDays ?? []).map((d) => WEEKDAYS[d - 1]?.[locale === 'fr' ? 2 : 1]).join(', ');
  return `${e.workStart}–${e.workEnd}${off ? ` · ${off} ${locale === 'fr' ? 'repos' : 'off'}` : ''}`;
}

/** Working hours and weekly rest days of one employee. */
export function ScheduleForm({ employee, onClose, onSaved }: { employee: any; onClose: () => void; onSaved: () => void }) {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const [weekend, setWeekend] = useState<Set<number>>(new Set(employee.weekendDays ?? [5]));
  const act = useAction();
  const flip = (d: number) => { const s = new Set(weekend); if (s.has(d)) s.delete(d); else s.add(d); setWeekend(s); };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body = { workStart: f.workStart, workEnd: f.workEnd, breakMinutes: Number(f.breakMinutes || 0), weekendDays: [...weekend] };
    if (await act.run(() => api(`${base}/employees/${employee.id}/schedule`, { method: 'PUT', body }))) onSaved();
  }
  return (
    <Modal title={`${tr('Working hours', 'Horaires de travail')} — ${employee.firstName} ${employee.lastName}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="grid2">
          <label>{tr('Starts at', 'Début')} *<input type="time" name="workStart" defaultValue={employee.workStart ?? '08:00'} required /></label>
          <label>{tr('Ends at', 'Fin')} *<input type="time" name="workEnd" defaultValue={employee.workEnd ?? '16:00'} required /></label>
          <label>{tr('Unpaid break (minutes)', 'Pause non payée (minutes)')}<input type="number" name="breakMinutes" min={0} max={600} defaultValue={employee.breakMinutes ?? 0} /></label>
        </div>
        <fieldset>
          <legend>{tr('Weekly rest days (weekend)', 'Jours de repos hebdomadaire')}</legend>
          <div className="row">
            {WEEKDAYS.map(([d, en, fr]) => (
              <button type="button" key={d} className={`chip ${weekend.has(d) ? 'on' : ''}`} onClick={() => flip(d)} aria-pressed={weekend.has(d)}>{weekend.has(d) ? '✓ ' : ''}{locale === 'fr' ? fr : en}</button>
            ))}
          </div>
        </fieldset>
        <p className="muted small">{tr('Used for late arrivals (15 min grace), overtime, expected hours and the dashboard’s “not punched” list. A shift ending before it starts runs past midnight.', 'Utilisé pour les retards (15 min de tolérance), les heures sup, les heures attendues et la liste « non pointés » du tableau de bord. Une fin avant le début passe minuit.')}</p>
        <ErrorText error={act.error} />
        <div className="row"><button disabled={act.busy}>{tr('Save', 'Enregistrer')}</button><button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button></div>
      </form>
    </Modal>
  );
}

const EMPLOYMENT: Record<string, [string, string]> = {
  PERMANENT: ['Permanent', 'CDI'], TEMPORARY: ['Temporary', 'Temporaire / CDD'], INTERN_PAID: ['Intern (paid)', 'Stagiaire (rémunéré)'],
  INTERN_UNPAID: ['Intern (unpaid)', 'Stagiaire (non rémunéré)'], FREELANCER: ['Freelancer', 'Freelance'],
};
export const employmentLabel = (t: string, locale: string) => EMPLOYMENT[t]?.[locale === 'fr' ? 1 : 0] ?? t;
