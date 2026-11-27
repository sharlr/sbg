'use client';
import { useState, type FormEvent } from 'react';
import { ResourceForm, type ResourceMeta } from './ResourcePage';
import { useTenant } from './TenantShell';
import { Badge, Card, Empty, ErrorText, Modal, useAction, useApi } from './ui';
import { api } from '@/lib/api';
import { date, num, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

/** Client page section: IT inventory, change history and credentials. */
export function ClientIt({ clientId }: { clientId: string }) {
  const { base, can } = useTenant();
  const { tr, locale } = useI18n();
  const it = useApi<{ assets: any[]; changes: any[]; credentials: any[] | null }>(`${base}/clients/${clientId}/it`);
  const metas = useApi<ResourceMeta[]>(`${base}/meta`);
  const meta = (n: string) => metas.data?.find((m) => m.name === n);
  const [form, setForm] = useState<{ meta: ResourceMeta; row: any } | null>(null);
  const [cred, setCred] = useState<any | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  const act = useAction();
  const reload = () => void it.reload();
  const open = (name: string, row: any) => { const m = meta(name); if (m) setForm({ meta: m, row }); };
  const writeIt = can('clientit.write');
  const writeCred = can('credentials.write');
  const d = it.data;
  if (!d) return <ErrorText error={it.error} />;

  async function reveal(c: any) {
    if (shown[c.id] !== undefined) { setShown(({ [c.id]: _, ...rest }) => rest); return; }
    const r = await act.run(() => api<{ password: string }>(`${base}/client-credentials/${c.id}/reveal`, { method: 'POST' }));
    if (r) setShown((s) => ({ ...s, [c.id]: r.password }));
  }
  async function copy(c: any) {
    const r = shown[c.id] ?? (await act.run(() => api<{ password: string }>(`${base}/client-credentials/${c.id}/reveal`, { method: 'POST' })))?.password;
    if (r !== undefined) await navigator.clipboard.writeText(r);
  }
  async function delCred(c: any) {
    if (confirm(tr(`Delete the credential “${c.label}”?`, `Supprimer l’identifiant « ${c.label} » ?`)) && await act.run(() => api(`${base}/client-credentials/${c.id}`, { method: 'DELETE' }))) reload();
  }
  async function del(name: string, row: any) {
    if (confirm(tr('Delete this record?', 'Supprimer cet enregistrement ?')) && await act.run(() => api(`${base}/r/${name}/${row.id}`, { method: 'DELETE' }))) reload();
  }

  return (
    <>
      <ErrorText error={act.error} />
      {can('clientit.read') && <>
        <Card title={tr('Client inventory', 'Inventaire client')} actions={writeIt && <button onClick={() => open('client-assets', { clientId, status: 'ACTIVE' })}>＋ {tr('Add equipment', 'Ajouter un équipement')}</button>}>
          {d.assets.length ? (
            <div className="table-wrap"><table>
              <thead><tr><th>{tr('Category', 'Catégorie')}</th><th>{tr('Name', 'Nom')}</th><th>{tr('Brand / model', 'Marque / modèle')}</th><th>{tr('Serial', 'N° série')}</th><th>{tr('IP / host', 'IP / hôte')}</th><th>{tr('OS / firmware', 'OS / firmware')}</th><th>{tr('Warranty', 'Garantie')}</th><th>{tr('Status', 'Statut')}</th>{writeIt && <th />}</tr></thead>
              <tbody>{d.assets.map((a) => (
                <tr key={a.id} className={a.status === 'RETIRED' ? 'faded' : ''}>
                  <td><span className="chip small">{a.category?.name}</span></td><td><strong>{a.name}</strong>{a.notes && <div className="muted small clip">{a.notes}</div>}</td>
                  <td>{[a.brand, a.model].filter(Boolean).join(' ') || '—'}</td><td className="mono">{a.serialNumber ?? '—'}</td>
                  <td className="mono">{[a.ipAddress, a.hostname].filter(Boolean).join(' · ') || '—'}</td><td>{a.osVersion ?? '—'}</td>
                  <td>{a.warrantyEnd ? <span className={a.warrantyEnd.slice(0, 10) < today() ? 'error' : ''}>{date(a.warrantyEnd, locale)}</span> : '—'}</td><td><Badge value={a.status} /></td>
                  {writeIt && <td className="actions"><button className="link" onClick={() => open('client-assets', a)}>✎</button><button className="link danger" onClick={() => del('client-assets', a)}>🗑</button></td>}
                </tr>
              ))}</tbody>
            </table></div>
          ) : <Empty />}
        </Card>
        <Card title={tr('Change history', 'Historique des changements')} actions={writeIt && <button onClick={() => open('client-changes', { clientId, changeDate: today(), changeType: 'ADDED' })}>＋ {tr('Record a change', 'Enregistrer un changement')}</button>}>
          {d.changes.length ? (
            <div className="table-wrap"><table>
              <thead><tr><th>{tr('Date', 'Date')}</th><th>{tr('Type', 'Type')}</th><th>{tr('What changed', 'Ce qui a changé')}</th><th>{tr('Equipment / material', 'Équipement / matériel')}</th><th>{tr('Requested by', 'Demandé par')}</th><th>{tr('Done by', 'Réalisé par')}</th>{writeIt && <th />}</tr></thead>
              <tbody>{d.changes.map((c) => (
                <tr key={c.id}>
                  <td>{date(c.changeDate, locale)}</td><td><Badge value={c.changeType} /></td><td className="pre-wrap">{c.description}</td>
                  <td>{c.asset ?? ''}{c.item && <div className="small">{c.item}{c.quantity != null && ` × ${num(c.quantity, locale)}`}</div>}</td>
                  <td>{c.requestedBy ?? '—'}{c.requestedAt && <div className="muted small">{date(c.requestedAt, locale)}</div>}</td><td>{c.performedBy ?? '—'}</td>
                  {writeIt && <td className="actions"><button className="link" onClick={() => open('client-changes', c)}>✎</button><button className="link danger" onClick={() => del('client-changes', c)}>🗑</button></td>}
                </tr>
              ))}</tbody>
            </table></div>
          ) : <Empty />}
        </Card>
      </>}
      {d.credentials && (
        <Card title={<>🔒 {tr('Credentials', 'Identifiants')}</>} actions={writeCred && <button onClick={() => setCred({})}>＋ {tr('Add credential', 'Ajouter un identifiant')}</button>}>
          <p className="muted small">{tr('Passwords are encrypted. Each reveal or copy is recorded in the audit trail.', 'Les mots de passe sont chiffrés. Chaque affichage ou copie est enregistré dans le journal d’audit.')}</p>
          {d.credentials.length ? (
            <div className="table-wrap"><table>
              <thead><tr><th>{tr('Label', 'Libellé')}</th><th>{tr('Host / URL', 'Hôte / URL')}</th><th>{tr('Username', 'Identifiant')}</th><th>{tr('Password', 'Mot de passe')}</th><th>{tr('Equipment', 'Équipement')}</th><th /></tr></thead>
              <tbody>{d.credentials.map((c) => (
                <tr key={c.id}>
                  <td><strong>{c.label}</strong>{c.notes && <div className="muted small clip">{c.notes}</div>}</td><td className="mono">{c.host ?? '—'}</td><td className="mono">{c.username ?? '—'}</td>
                  <td className="mono">{c.hasPassword ? (shown[c.id] ?? '••••••••') : '—'}</td><td>{c.asset ?? '—'}</td>
                  <td className="actions">
                    {c.hasPassword && <><button className="link" onClick={() => reveal(c)}>{shown[c.id] !== undefined ? tr('Hide', 'Masquer') : tr('Show', 'Afficher')}</button><button className="link" onClick={() => copy(c)}>{tr('Copy', 'Copier')}</button></>}
                    {writeCred && <><button className="link" onClick={() => setCred(c)}>✎</button><button className="link danger" onClick={() => delCred(c)}>🗑</button></>}
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <Empty />}
        </Card>
      )}
      {form && <ResourceForm meta={form.meta} row={form.row} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}
      {cred && <CredentialForm clientId={clientId} row={cred} onClose={() => setCred(null)} onSaved={() => { setCred(null); setShown({}); reload(); }} />}
    </>
  );
}

/** Add / edit one credential. Without a fixed client (credentials module) the client is picked here. */
export function CredentialForm({ clientId: fixedClient, row, onClose, onSaved }: { clientId?: string; row: any; onClose: () => void; onSaved: () => void }) {
  const { base, can } = useTenant();
  const { tr } = useI18n();
  const act = useAction();
  const isNew = !row.id;
  const [clientId, setClientId] = useState<string>(fixedClient ?? row.clientId ?? "");
  const clients = useApi<{ id: string; label: string }[]>(!fixedClient && isNew ? `${base}/r/clients/options` : null);
  const assets = useApi<{ id: string; name: string }[]>(clientId && can("credentials.write") ? `${base}/client-credentials/assets?clientId=${clientId}` : null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body: Record<string, unknown> = { label: f.label, host: f.host || null, username: f.username || null, notes: f.notes || null, assetId: f.assetId || null };
    if (isNew) body.clientId = clientId;
    if (isNew || f.password) body.password = f.password || null; // editing: blank keeps the current password
    if (await act.run(() => api(isNew ? `${base}/client-credentials` : `${base}/client-credentials/${row.id}`, { method: isNew ? 'POST' : 'PATCH', body }))) onSaved();
  }
  return (
    <Modal title={isNew ? tr('New credential', 'Nouvel identifiant') : row.label} onClose={onClose}>
      <form onSubmit={submit} autoComplete="off">
        {!fixedClient && isNew && (
          <label>{tr('Client', 'Client')} *
            <select value={clientId} onChange={(e) => setClientId(e.target.value)} required>
              <option value="">—</option>{clients.data?.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        )}
        <label>{tr('Label', 'Libellé')} *<input name="label" defaultValue={row.label ?? ''} placeholder={tr('e.g. Firewall admin, Office 365, Wi-Fi', 'ex. Admin pare-feu, Office 365, Wi-Fi')} required maxLength={200} /></label>
        <div className="grid2">
          <label>{tr('Host / URL', 'Hôte / URL')}<input name="host" defaultValue={row.host ?? ''} maxLength={500} /></label>
          <label>{tr('Username', 'Identifiant')}<input name="username" defaultValue={row.username ?? ''} maxLength={300} autoComplete="off" /></label>
          <label>{tr('Password', 'Mot de passe')}<input name="password" type="password" autoComplete="new-password" maxLength={2000} placeholder={isNew ? '' : tr('Leave blank to keep', 'Laisser vide pour conserver')} /></label>
          <label>{tr('Equipment', 'Équipement')}
            <select name="assetId" defaultValue={row.assetId ?? ''} key={assets.data ? clientId : "loading"}><option value="">—</option>{assets.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          </label>
        </div>
        <label>{tr('Notes', 'Notes')}<textarea name="notes" rows={3} defaultValue={row.notes ?? ''} /></label>
        <ErrorText error={act.error} />
        <div className="row"><button disabled={act.busy}>{tr('Save', 'Enregistrer')}</button><button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button></div>
      </form>
    </Modal>
  );
}
