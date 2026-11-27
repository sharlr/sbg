'use client';
import { useEffect, useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, Empty, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Backup { id: string; version: number; fileName: string; sizeBytes: number; kind: 'AUTO' | 'MANUAL' | 'PRE_RESTORE'; createdAt: string; expiresAt: string | null }
interface Schedule { timeOfDay: string; retentionDays: number; enabled: boolean; nextRunAt: string }

const size = (n: number) => (n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`);

export default function BackupsPage() {
  const { base, slug } = useTenant();
  const { tr, locale } = useI18n();
  const list = useApi<{ items: Backup[]; schedule: Schedule | null; timezone: string }>(`${base}/backups`);
  const act = useAction();
  const [restoring, setRestoring] = useState<Backup | 'pick' | null>(null);
  const [done, setDone] = useState('');
  const s = list.data?.schedule;
  const [form, setForm] = useState({ timeOfDay: '00:00', retentionDays: 30, enabled: false });
  useEffect(() => { if (s) setForm({ timeOfDay: s.timeOfDay, retentionDays: s.retentionDays, enabled: s.enabled }); }, [s]);
  const dirty = !s ? form.enabled : form.timeOfDay !== s.timeOfDay || form.retentionDays !== s.retentionDays || form.enabled !== s.enabled;

  const inDays = (v: string) => {
    const d = Math.ceil((new Date(v).getTime() - Date.now()) / 86_400_000);
    return d <= 0 ? tr('today', 'aujourd’hui') : tr(`in ${d} day${d > 1 ? 's' : ''}`, `dans ${d} jour${d > 1 ? 's' : ''}`);
  };

  async function backupNow() {
    setDone('');
    const b = await act.run(() => api<Backup>(`${base}/backups`, { method: 'POST' }));
    if (b) { setDone(tr(`Version ${b.version} created.`, `Version ${b.version} créée.`)); await list.reload(); }
  }
  async function saveSchedule() {
    if (await act.run(() => api(`${base}/backups/schedule`, { method: 'PUT', body: form }))) await list.reload();
  }
  async function remove(b: Backup) {
    if (!confirm(tr(`Delete backup version ${b.version}? This cannot be undone.`, `Supprimer la sauvegarde version ${b.version} ? Action irréversible.`))) return;
    if (await act.run(() => api(`${base}/backups/${b.id}`, { method: 'DELETE' }))) await list.reload();
  }

  return (
    <>
      <div className="page-head">
        <h1>{tr('Backup & Restore', 'Sauvegarde & restauration')}</h1>
        <div className="row">
          <button className="secondary" onClick={() => setRestoring('pick')} disabled={!list.data?.items.length}>↺ {tr('Restore', 'Restaurer')}</button>
          <button onClick={backupNow} disabled={act.busy}>{act.busy ? tr('Working…', 'En cours…') : `+ ${tr('New backup', 'Nouvelle sauvegarde')}`}</button>
        </div>
      </div>
      <ErrorText error={list.error || act.error} />
      {done && <p className="ok">{done}</p>}

      <Card title={tr('Scheduled backups', 'Sauvegardes planifiées')}>
        <div className="schedule-row">
          <div className="schedule-info">
            <div className="schedule-title">{form.enabled ? tr(`Daily at ${form.timeOfDay}`, `Tous les jours à ${form.timeOfDay}`) : tr('Automatic backups are off', 'Sauvegardes automatiques désactivées')}</div>
            <div className="muted small">
              {s?.enabled && <>{tr('Next backup', 'Prochaine sauvegarde')}: {date(s.nextRunAt, locale, true)} · </>}
              {tr(`Kept ${form.retentionDays} days`, `Conservées ${form.retentionDays} jours`)} · {list.data?.timezone}
            </div>
          </div>
          <label>{tr('Time', 'Heure')}<input type="time" value={form.timeOfDay} onChange={(e) => setForm({ ...form, timeOfDay: e.target.value })} /></label>
          <label>{tr('Retention (days)', 'Conservation (jours)')}<input type="number" min={1} max={365} value={form.retentionDays} onChange={(e) => setForm({ ...form, retentionDays: Number(e.target.value) })} /></label>
          <label className="toggle-row">
            <span>{tr('Enabled', 'Activé')}</span>
            <button type="button" role="switch" aria-checked={form.enabled} className={`switch ${form.enabled ? 'on' : ''}`} onClick={() => setForm({ ...form, enabled: !form.enabled })}><span /></button>
          </label>
          {dirty && <button onClick={saveSchedule} disabled={act.busy}>{tr('Save', 'Enregistrer')}</button>}
        </div>
      </Card>

      <Card title={tr('Backup versions', 'Versions de sauvegarde')}>
        {list.data && !list.data.items.length ? <Empty>{tr('No backups yet. Click “New backup” to create the first one.', 'Aucune sauvegarde. Cliquez sur « Nouvelle sauvegarde » pour créer la première.')}</Empty> : (
          <div className="backup-list">
            {list.data?.items.map((b) => (
              <div key={b.id} className="backup-item">
                <div className="backup-icon">🗄</div>
                <div className="backup-main">
                  <div className="backup-title">
                    {tr('Version', 'Version')} {b.version}
                    <span className={`chip small ${b.kind === 'AUTO' ? 'on' : ''}`}>{b.kind === 'AUTO' ? 'Auto' : b.kind === 'MANUAL' ? tr('Manual', 'Manuelle') : tr('Before restore', 'Avant restauration')}</span>
                  </div>
                  <div className="muted small">{b.fileName}</div>
                </div>
                <div className="backup-meta">
                  <div>{size(b.sizeBytes)}</div>
                  <div className="muted small">{date(b.createdAt, locale, true)}</div>
                </div>
                <div className="backup-meta">{b.expiresAt ? <span className="muted small">{tr('Expires', 'Expire')} {inDays(b.expiresAt)}</span> : <span className="muted small">{tr('Kept until deleted', 'Conservée jusqu’à suppression')}</span>}</div>
                <div className="actions">
                  <button className="link" title={tr('Restore this version', 'Restaurer cette version')} onClick={() => setRestoring(b)}>↺</button>
                  <a className="link" title={tr('Download', 'Télécharger')} href={`/api/v1${base}/backups/${b.id}/download`} download>⬇</a>
                  <button className="link danger" title={tr('Delete', 'Supprimer')} onClick={() => remove(b)}>🗑</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {restoring && list.data && (
        <RestoreModal backups={list.data.items} initial={restoring === 'pick' ? list.data.items[0] : restoring} slug={slug}
          onClose={() => setRestoring(null)} onDone={(m) => { setRestoring(null); setDone(m); void list.reload(); }} />
      )}
    </>
  );
}

function RestoreModal({ backups, initial, slug, onClose, onDone }: { backups: Backup[]; initial: Backup; slug: string; onClose: () => void; onDone: (m: string) => void }) {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const [pick, setPick] = useState(initial.id);
  const [confirm, setConfirm] = useState('');
  const act = useAction();
  const b = backups.find((x) => x.id === pick)!;
  async function go() {
    const r = await act.run(() => api<{ restored: number; safetyVersion: number }>(`${base}/backups/${pick}/restore`, { method: 'POST', body: { confirm } }));
    if (r) onDone(tr(`Version ${r.restored} restored. The data as it was just before is kept as version ${r.safetyVersion}.`, `Version ${r.restored} restaurée. Les données d’avant sont conservées en version ${r.safetyVersion}.`));
  }
  return (
    <Modal title={tr('Restore a backup', 'Restaurer une sauvegarde')} onClose={act.busy ? () => undefined : onClose}>
      <label>{tr('Version', 'Version')}
        <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={act.busy}>
          {backups.map((x) => <option key={x.id} value={x.id}>{tr('Version', 'Version')} {x.version} · {date(x.createdAt, locale, true)}</option>)}
        </select>
      </label>
      <p className="warn-box">
        {tr(
          `All company data will be replaced by version ${b.version} (${date(b.createdAt, locale, true)}). Everything recorded after that is removed. A safety backup of the current data is taken first. Users may be interrupted for a moment.`,
          `Toutes les données de la société seront remplacées par la version ${b.version} (${date(b.createdAt, locale, true)}). Tout ce qui a été saisi après est supprimé. Une sauvegarde de sécurité des données actuelles est faite d’abord. Les utilisateurs peuvent être interrompus un instant.`,
        )}
      </p>
      <label>{tr(`Type the company code “${slug}” to confirm`, `Saisissez le code société « ${slug} » pour confirmer`)}<input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoCapitalize="none" spellCheck={false} /></label>
      <ErrorText error={act.error} />
      <div className="row end">
        <button className="secondary" onClick={onClose} disabled={act.busy}>{tr('Cancel', 'Annuler')}</button>
        <button className="danger" onClick={go} disabled={act.busy || confirm !== slug}>{act.busy ? tr('Restoring…', 'Restauration…') : tr('Restore', 'Restaurer')}</button>
      </div>
    </Modal>
  );
}
