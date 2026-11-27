'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, Empty, ErrorText, Modal, RefSelect, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, time } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Task {
  id: string; kind: 'TASK' | 'MEETING' | 'REMINDER'; title: string; description: string | null; priority: string; status: string;
  startAt: string | null; endAt: string | null; dueAt: string | null; location: string | null; clientId: string | null; client: string | null;
  assigneeIds: string[]; assignees: { id: string; name: string }[]; remindMinutes: number | null; repeat: string; canEdit: boolean; createdBy: string;
}

const ICON: Record<string, string> = { TASK: '☑', MEETING: '👥', REMINDER: '⏰' };
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** Local "YYYY-MM-DDTHH:mm" for datetime-local inputs. */
const local = (v: string | null) => {
  if (!v) return '';
  const d = new Date(v);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export default function TasksPage() {
  const { base, can } = useTenant();
  const { tr, locale } = useI18n();
  const sp = useSearchParams();
  const manage = can('tasks.manage');
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [status, setStatus] = useState<'open' | 'done' | 'all'>('open');
  const [kind, setKind] = useState('');
  const [assignee, setAssignee] = useState('');
  const [view, setView] = useState<'agenda' | 'list'>('agenda');
  const qs = new URLSearchParams({ scope, status, ...(kind && { kind }), ...(assignee && { assignee }) });
  const list = useApi<Task[]>(`${base}/tasks?${qs}`);
  const people = useApi<{ id: string; label: string; me?: boolean }[]>(`${base}/tasks/people`);
  const [editing, setEditing] = useState<Partial<Task> | null>(null);
  const act = useAction();

  // Opened from the bell (?id=…): open that item once, then drop the id from the URL so reloading the list
  // (after save / close / done) does not reopen it. Fetched directly so it opens whatever the filters are.
  const router = useRouter();
  const pathname = usePathname();
  const opened = useRef<string | null>(null);
  useEffect(() => {
    const want = sp.get('id');
    if (!want) { opened.current = null; return; } // so the same reminder can be opened again later
    if (opened.current === want) return;
    opened.current = want;
    router.replace(pathname, { scroll: false });
    api<Task[]>(`${base}/tasks?status=all&scope=${manage ? 'all' : 'mine'}`).then((all) => {
      const t = all.find((x) => x.id === want);
      if (t) setEditing(t);
    }).catch(() => undefined);
  }, [sp, base, manage, router, pathname]);

  async function setTaskStatus(t: Task, s: string) {
    if (await act.run(() => api(`${base}/tasks/${t.id}/status`, { method: 'POST', body: { status: s } }))) await list.reload();
  }

  const fmt = (v: string | null, withDate = true) => (v ? (withDate ? dateTime(v, locale) : time(v)) : '');
  const when = (t: Task) => t.startAt ?? t.dueAt;
  const late = (t: Task) => ['OPEN', 'IN_PROGRESS'].includes(t.status) && !!(t.dueAt ?? t.endAt ?? t.startAt) && new Date((t.dueAt ?? t.endAt ?? t.startAt)!) < new Date();

  // Agenda buckets: overdue, today, tomorrow, this week, later, no date.
  const today = startOfDay(new Date()).getTime();
  const DAY = 86_400_000;
  const bucket = (t: Task) => {
    const w = when(t);
    if (!w) return 5;
    const d = new Date(w).getTime();
    if (late(t) && d < today) return 0;
    if (d < today + DAY) return 1;
    if (d < today + 2 * DAY) return 2;
    if (d < today + 7 * DAY) return 3;
    return 4;
  };
  const BUCKETS = [tr('Overdue', 'En retard'), tr('Today', 'Aujourd’hui'), tr('Tomorrow', 'Demain'), tr('Next 7 days', '7 prochains jours'), tr('Later', 'Plus tard'), tr('No date', 'Sans date')];
  const rows = list.data ?? [];

  const card = (t: Task) => (
    <div key={t.id} className={`task-card p-${t.priority} ${t.status === 'DONE' ? 'done' : ''} ${late(t) ? 'late' : ''}`}>
      <button className="task-check" title={t.status === 'DONE' ? tr('Reopen', 'Rouvrir') : tr('Mark done', 'Marquer terminé')} onClick={() => setTaskStatus(t, t.status === 'DONE' ? 'OPEN' : 'DONE')}>
        {t.status === 'DONE' ? '✓' : ''}
      </button>
      <div className="task-main" onClick={() => setEditing(t)}>
        <div className="task-title">{ICON[t.kind]} {t.title}{t.repeat !== 'NONE' && <span className="chip small">↻ {t.repeat.toLowerCase()}</span>}{t.priority === 'URGENT' || t.priority === 'HIGH' ? <span className={`chip small prio-${t.priority}`}>{t.priority === 'URGENT' ? tr('Urgent', 'Urgent') : tr('High', 'Haute')}</span> : null}</div>
        <div className="muted small">
          {t.startAt && <>{fmt(t.startAt)}{t.endAt && ` – ${fmt(t.endAt, new Date(t.endAt).toDateString() !== new Date(t.startAt).toDateString())}`}</>}
          {!t.startAt && t.dueAt && <>{tr('Due', 'Échéance')} {fmt(t.dueAt)}</>}
          {t.location && <> · 📍 {t.location}</>}
          {t.client && <> · {t.client}</>}
          {t.status === 'IN_PROGRESS' && <> · <b>{tr('In progress', 'En cours')}</b></>}
        </div>
        {t.assignees.length > 0 && <div className="chips">{t.assignees.map((a) => <span key={a.id} className="chip small">{a.name}</span>)}</div>}
      </div>
      <div className="task-actions">
        {t.status === 'OPEN' && <button className="link" onClick={() => setTaskStatus(t, 'IN_PROGRESS')}>{tr('Start', 'Démarrer')}</button>}
      </div>
    </div>
  );

  return (
    <>
      <div className="page-head">
        <h1>{tr('Tasks & meetings', 'Tâches & réunions')}</h1>
        <div className="row">
          <div className="seg">
            <button className={view === 'agenda' ? 'on' : ''} onClick={() => setView('agenda')}>{tr('Agenda', 'Agenda')}</button>
            <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>{tr('List', 'Liste')}</button>
          </div>
          <button onClick={() => setEditing({ kind: 'MEETING' })}>+ {tr('Meeting', 'Réunion')}</button>
          <button onClick={() => setEditing({ kind: 'TASK' })}>+ {tr('Task', 'Tâche')}</button>
          <button className="secondary" onClick={() => setEditing({ kind: 'REMINDER' })}>+ {tr('Reminder', 'Rappel')}</button>
        </div>
      </div>
      <Card>
        <div className="filters">
          {manage && (
            <label>{tr('Show', 'Afficher')}
              <select value={scope} onChange={(e) => setScope(e.target.value as 'mine' | 'all')}>
                <option value="mine">{tr('My tasks', 'Mes tâches')}</option><option value="all">{tr('Everyone', 'Tout le monde')}</option>
              </select>
            </label>
          )}
          <label>{tr('Status', 'Statut')}
            <select value={status} onChange={(e) => setStatus(e.target.value as 'open')}>
              <option value="open">{tr('To do', 'À faire')}</option><option value="done">{tr('Done / cancelled', 'Terminées / annulées')}</option><option value="all">{tr('All', 'Toutes')}</option>
            </select>
          </label>
          <label>{tr('Type', 'Type')}
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">{tr('All', 'Tous')}</option><option value="TASK">{tr('Tasks', 'Tâches')}</option><option value="MEETING">{tr('Meetings', 'Réunions')}</option><option value="REMINDER">{tr('Reminders', 'Rappels')}</option>
            </select>
          </label>
          {manage && (
            <label>{tr('Assigned to', 'Assigné à')}
              <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">{tr('Anyone', 'Tous')}</option>
                {people.data?.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
          )}
        </div>
      </Card>
      <ErrorText error={list.error || act.error} />
      {list.data && !rows.length && <Card><Empty>{tr('Nothing here. Plan a meeting or add a task.', 'Rien ici. Planifiez une réunion ou ajoutez une tâche.')}</Empty></Card>}
      {view === 'agenda' ? BUCKETS.map((label, i) => {
        const items = rows.filter((t) => bucket(t) === i);
        return items.length ? <Card key={i} title={<span className={i === 0 ? 'bad-text' : ''}>{label} <span className="muted">({items.length})</span></span>}><div className="task-list">{items.map(card)}</div></Card> : null;
      }) : (
        <Card>
          <div className="table-wrap">
            <table>
              <thead><tr><th /><th>{tr('Title', 'Titre')}</th><th>{tr('When', 'Quand')}</th><th>{tr('Assigned to', 'Assigné à')}</th><th>{tr('Priority', 'Priorité')}</th><th>{tr('Status', 'Statut')}</th></tr></thead>
              <tbody>{rows.map((t) => (
                <tr key={t.id} className={`clickable ${late(t) ? 'row-late' : ''}`} onClick={() => setEditing(t)}>
                  <td>{ICON[t.kind]}</td><td>{t.title}</td><td className="nowrap">{fmt(when(t))}</td>
                  <td>{t.assignees.map((a) => a.name).join(', ') || '—'}</td><td>{t.priority}</td><td>{t.status.replace('_', ' ')}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      )}
      {editing && <TaskForm key={editing.id ?? `new-${editing.kind}`} task={editing} people={people.data ?? []} onClose={() => setEditing(null)} onDone={() => { setEditing(null); void list.reload(); }} />}
    </>
  );
}

function TaskForm({ task, people, onClose, onDone }: { task: Partial<Task>; people: { id: string; label: string; me?: boolean }[]; onClose: () => void; onDone: () => void }) {
  const { base, can } = useTenant();
  const { tr } = useI18n();
  const isNew = !task.id;
  const [kind, setKind] = useState(task.kind ?? 'TASK');
  const me = people.find((p) => p.me);
  const [assignees, setAssignees] = useState<Set<string>>(new Set(task.assigneeIds ?? (me ? [me.id] : [])));
  const [clientId, setClientId] = useState(task.clientId ?? '');
  const act = useAction();
  const readOnly = !isNew && !task.canEdit;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const iso = (v?: string) => (v ? new Date(v).toISOString() : null);
    const body = {
      kind, title: f.title, description: f.description || null, priority: f.priority, location: f.location || null,
      startAt: iso(f.startAt), endAt: iso(f.endAt), dueAt: iso(f.dueAt), clientId: clientId || null,
      assigneeIds: [...assignees], remindMinutes: f.remindMinutes === '' ? null : Number(f.remindMinutes), repeat: f.repeat,
    };
    const ok = await act.run(() => (isNew ? api(`${base}/tasks`, { method: 'POST', body }) : api(`${base}/tasks/${task.id}`, { method: 'PATCH', body })));
    if (ok) onDone();
  }
  async function status(s: string) {
    if (await act.run(() => api(`${base}/tasks/${task.id}/status`, { method: 'POST', body: { status: s } }))) onDone();
  }
  async function remove() {
    if (!confirm(tr('Delete this item?', 'Supprimer cet élément ?'))) return;
    if (await act.run(() => api(`${base}/tasks/${task.id}`, { method: 'DELETE' }))) onDone();
  }
  const flip = (v: string) => { const s = new Set(assignees); if (s.has(v)) s.delete(v); else s.add(v); setAssignees(s); };

  return (
    <Modal title={isNew ? ({ TASK: tr('New task', 'Nouvelle tâche'), MEETING: tr('New meeting', 'Nouvelle réunion'), REMINDER: tr('New reminder', 'Nouveau rappel') } as Record<string, string>)[kind] : task.title} onClose={onClose} wide>
      <form onSubmit={submit}>
        <fieldset disabled={readOnly} className="plain">
          <div className="seg" style={{ marginBottom: 12 }}>
            {(['TASK', 'MEETING', 'REMINDER'] as const).map((k) => <button type="button" key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{ICON[k]} {k === 'TASK' ? tr('Task', 'Tâche') : k === 'MEETING' ? tr('Meeting', 'Réunion') : tr('Reminder', 'Rappel')}</button>)}
          </div>
          <label>{tr('Title', 'Titre')} *<input name="title" defaultValue={task.title ?? ''} required maxLength={300} autoFocus={isNew} /></label>
          <div className="grid3">
            <label>{kind === 'MEETING' ? tr('Starts', 'Début') + ' *' : tr('Planned start', 'Début prévu')}<input type="datetime-local" name="startAt" defaultValue={local(task.startAt ?? null)} required={kind === 'MEETING'} /></label>
            <label>{tr('Ends', 'Fin')}<input type="datetime-local" name="endAt" defaultValue={local(task.endAt ?? null)} /></label>
            {kind !== 'MEETING' && <label>{tr('Deadline', 'Échéance')}<input type="datetime-local" name="dueAt" defaultValue={local(task.dueAt ?? null)} /></label>}
            <label>{tr('Priority', 'Priorité')}
              <select name="priority" defaultValue={task.priority ?? 'NORMAL'}>
                <option value="LOW">{tr('Low', 'Basse')}</option><option value="NORMAL">{tr('Normal', 'Normale')}</option><option value="HIGH">{tr('High', 'Haute')}</option><option value="URGENT">{tr('Urgent', 'Urgente')}</option>
              </select>
            </label>
            <label>{tr('Remind me', 'Me rappeler')}
              <select name="remindMinutes" defaultValue={task.remindMinutes === undefined ? (kind === 'MEETING' ? '15' : '') : task.remindMinutes === null ? '' : String(task.remindMinutes)}>
                <option value="">{tr('At the time', 'À l’heure prévue')}</option><option value="0">{tr('0 min before', '0 min avant')}</option>
                <option value="15">15 min</option><option value="30">30 min</option><option value="60">1 h</option><option value="120">2 h</option>
                <option value="1440">{tr('1 day', '1 jour')}</option><option value="2880">{tr('2 days', '2 jours')}</option><option value="10080">{tr('1 week', '1 semaine')}</option>
              </select>
            </label>
            <label>{tr('Repeat', 'Répéter')}
              <select name="repeat" defaultValue={task.repeat ?? 'NONE'}>
                <option value="NONE">{tr('Never', 'Jamais')}</option><option value="DAILY">{tr('Daily', 'Chaque jour')}</option><option value="WEEKLY">{tr('Weekly', 'Chaque semaine')}</option><option value="MONTHLY">{tr('Monthly', 'Chaque mois')}</option>
              </select>
            </label>
            <label>{tr('Location', 'Lieu')}<input name="location" defaultValue={task.location ?? ''} maxLength={300} /></label>
            {can('clients.read') && <label>{tr('Client (optional)', 'Client (facultatif)')}<RefSelect path={`${base}/r/clients/options`} value={clientId} onChange={setClientId} /></label>}
          </div>
          <label>{tr('Details / agenda', 'Détails / ordre du jour')}<textarea name="description" rows={3} defaultValue={task.description ?? ''} /></label>
          <div className="field-label">{kind === 'MEETING' ? tr('Participants', 'Participants') : tr('Assigned to', 'Assigné à')}</div>
          {!people.length ? <p className="muted small">{tr('Link your login to an employee record to assign tasks.', 'Liez votre compte à une fiche employé pour assigner des tâches.')}</p> : (
            <div className="chips pick">
              {people.map((p) => <button type="button" key={p.id} className={`chip ${assignees.has(p.id) ? 'on' : ''}`} onClick={() => flip(p.id)}>{assignees.has(p.id) ? '✓ ' : ''}{p.label}{p.me ? ` (${tr('me', 'moi')})` : ''}</button>)}
            </div>
          )}
        </fieldset>
        {readOnly && <p className="muted small">{tr('Only the organiser or a manager can edit this; you can update its status.', 'Seul l’organisateur ou un responsable peut le modifier ; vous pouvez changer son statut.')}</p>}
        <ErrorText error={act.error} />
        <div className="row end">
          {!isNew && task.canEdit && <button type="button" className="link danger" onClick={remove}>{tr('Delete', 'Supprimer')}</button>}
          {!isNew && task.status !== 'DONE' && <button type="button" className="secondary" onClick={() => status('DONE')}>✓ {tr('Mark done', 'Terminer')}</button>}
          {!isNew && task.status !== 'CANCELLED' && task.status !== 'DONE' && <button type="button" className="secondary" onClick={() => status('CANCELLED')}>{tr('Cancel it', 'Annuler')}</button>}
          {!isNew && (task.status === 'DONE' || task.status === 'CANCELLED') && <button type="button" className="secondary" onClick={() => status('OPEN')}>{tr('Reopen', 'Rouvrir')}</button>}
          {!readOnly && <button disabled={act.busy}>{isNew ? tr('Create', 'Créer') : tr('Save', 'Enregistrer')}</button>}
        </div>
      </form>
    </Modal>
  );
}
