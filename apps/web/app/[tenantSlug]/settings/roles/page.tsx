'use client';
import { useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

/** Role × permission matrix. The owner role always holds every permission. */
export default function RolesPage() {
  const { base } = useTenant();
  const { tr } = useI18n();
  const roles = useApi<any[]>(`${base}/roles`);
  const perms = useApi<string[]>(`${base}/permissions`);
  const [draft, setDraft] = useState<Record<string, Set<string>>>({});
  const [newRole, setNewRole] = useState({ code: '', name: '' });
  const act = useAction();

  const current = (r: any) => draft[r.id] ?? new Set<string>(r.permissions);
  const toggle = (r: any, p: string) => {
    const s = new Set(current(r));
    if (s.has(p)) s.delete(p); else s.add(p);
    setDraft({ ...draft, [r.id]: s });
  };
  async function save(r: any) {
    if (await act.run(() => api(`${base}/roles/${r.id}`, { method: 'PUT', body: { permissions: [...current(r)] } }))) {
      const { [r.id]: _, ...rest } = draft;
      setDraft(rest);
      await roles.reload();
    }
  }
  async function create() {
    if (await act.run(() => api(`${base}/roles`, { method: 'POST', body: { ...newRole, permissions: [] } }))) { setNewRole({ code: '', name: '' }); await roles.reload(); }
  }

  return (
    <>
      <h1>{tr('Roles & permissions', 'Rôles & permissions')}</h1>
      <p className="muted">{tr('Permissions are enforced by the server for every request, export and document link.', 'Les permissions sont appliquées par le serveur sur chaque requête, export et lien de document.')}</p>
      <Card>
        <div className="row">
          <input placeholder="CODE" value={newRole.code} onChange={(e) => setNewRole({ ...newRole, code: e.target.value.toUpperCase() })} />
          <input placeholder={tr('Role name', 'Nom du rôle')} value={newRole.name} onChange={(e) => setNewRole({ ...newRole, name: e.target.value })} />
          <button onClick={create} disabled={!newRole.code || !newRole.name}>{tr('Add role', 'Ajouter un rôle')}</button>
        </div>
      </Card>
      <ErrorText error={roles.error || perms.error || act.error} />
      {roles.data && perms.data && (
        <Card>
          <div className="table-wrap">
            <table className="matrix">
              <thead><tr><th>{tr('Permission', 'Permission')}</th>{roles.data.map((r) => <th key={r.id} title={r.code}>{r.name}</th>)}</tr></thead>
              <tbody>
                {perms.data.map((p) => (
                  <tr key={p}><td><code>{p}</code></td>
                    {roles.data!.map((r) => (
                      <td key={r.id}><input type="checkbox" aria-label={`${r.name} ${p}`} checked={current(r).has(p)} disabled={r.code === 'TENANT_OWNER'} onChange={() => toggle(r, p)} /></td>
                    ))}
                  </tr>
                ))}
                <tr><td />{roles.data.map((r) => <td key={r.id}>{draft[r.id] && <button onClick={() => save(r)}>{tr('Save', 'Enregistrer')}</button>}</td>)}</tr>
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
