'use client';
import { useState, type FormEvent } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Avatar } from '@/components/Avatar';
import { Badge, Card, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface UserRow {
  userId: string; username: string | null; fullName: string | null; email: string | null; designation: string | null;
  allBranches: boolean; branchIds: string[]; membership: string; account?: string; avatar: string | null;
  language: string | null; theme: string | null; lastLoginAt: string | null; roles: string[];
}

export default function UsersPage() {
  const { base, me } = useTenant();
  const { tr, locale } = useI18n();
  const users = useApi<UserRow[]>(`${base}/users`);
  const roles = useApi<any[]>(`${base}/roles`);
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null);
  const [q, setQ] = useState('');
  const [link, setLink] = useState('');
  const roleName = (code: string) => roles.data?.find((r) => r.code === code)?.name ?? code;
  const shown = (users.data ?? []).filter((u) => !q || [u.fullName, u.username, u.email, u.designation].some((x) => x?.toLowerCase().includes(q.toLowerCase())));

  return (
    <>
      <div className="page-head">
        <h1>{tr('Users', 'Utilisateurs')}</h1>
        <div className="row">
          <input className="search" placeholder={tr('Search users', 'Rechercher')} value={q} onChange={(e) => setQ(e.target.value)} />
          <button onClick={() => setEditing('new')}>+ {tr('New user', 'Nouvel utilisateur')}</button>
        </div>
      </div>
      {link && (
        <Card>
          <p className="ok">{tr('Send this one-time invitation link to the user (valid 7 days):', 'Envoyez ce lien d’invitation à usage unique (valable 7 jours) :')}</p>
          <code className="break">{link}</code>
        </Card>
      )}
      <ErrorText error={users.error} />
      <Card>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{tr('User', 'Utilisateur')}</th><th>Email</th><th>{tr('Designation', 'Fonction')}</th><th>{tr('Roles', 'Rôles')}</th>
                <th>{tr('Status', 'Statut')}</th><th>{tr('Last sign-in', 'Dernière connexion')}</th><th />
              </tr>
            </thead>
            <tbody>{shown.map((u) => {
              const name = u.fullName || u.username || u.email || '?';
              return (
                <tr key={u.userId} className="clickable" onClick={() => setEditing(u)}>
                  <td>
                    <div className="u-cell">
                      <Avatar name={name} src={u.avatar} />
                      <div><div className="u-name">{name}{u.userId === me.user.id && <span className="muted"> ({tr('you', 'vous')})</span>}</div>{u.username && <div className="muted small">@{u.username}</div>}</div>
                    </div>
                  </td>
                  <td>{u.email ?? <span className="muted">—</span>}</td>
                  <td>{u.designation ?? <span className="muted">—</span>}</td>
                  <td><div className="chips">{u.roles.map((r) => <span key={r} className="chip">{roleName(r)}</span>)}</div></td>
                  <td><Badge value={u.membership === 'REVOKED' ? 'INACTIVE' : u.membership} /></td>
                  <td>{u.lastLoginAt ? date(u.lastLoginAt, locale, true) : <span className="muted">{tr('Never', 'Jamais')}</span>}</td>
                  <td className="actions"><button className="link" onClick={(e) => { e.stopPropagation(); setEditing(u); }}>{tr('Edit', 'Modifier')}</button></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </Card>
      {editing && roles.data && (
        <UserForm user={editing === 'new' ? null : editing} roles={roles.data} onClose={() => setEditing(null)}
          onDone={(url) => { setEditing(null); setLink(url ?? ''); void users.reload(); }} />
      )}
    </>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <button type="button" role="switch" aria-checked={checked} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}><span /></button>
    </label>
  );
}

function UserForm({ user, roles, onClose, onDone }: { user: UserRow | null; roles: any[]; onClose: () => void; onDone: (url?: string) => void }) {
  const { base, me } = useTenant();
  const { tr } = useI18n();
  const branches = useApi<{ id: string; label: string }[]>(`${base}/r/branches/options`);
  const [picked, setPicked] = useState<Set<string>>(new Set(user?.roles ?? []));
  const [active, setActive] = useState(user ? user.membership !== 'REVOKED' : true);
  const [allBranches, setAllBranches] = useState(user?.allBranches ?? true);
  const [branchIds, setBranchIds] = useState<Set<string>>(new Set(user?.branchIds ?? []));
  const act = useAction();
  const self = user?.userId === me.user.id;

  const flip = (s: Set<string>, v: string, set: (x: Set<string>) => void) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); set(n); };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body: Record<string, unknown> = {
      username: f.username.trim().toLowerCase(), fullName: f.fullName.trim(), email: f.email.trim() || null, designation: f.designation.trim() || null,
      language: f.language, theme: f.theme, active, allBranches, branchIds: allBranches ? [] : [...branchIds], roles: [...picked],
    };
    if (f.password) {
      if (f.password !== f.password2) return act.setError(tr('The two passwords do not match', 'Les deux mots de passe ne correspondent pas'));
      body.password = f.password;
    }
    if (user) {
      // Only send what changed: people shared with other companies keep their own identity.
      const same = (k: string, v: unknown) => JSON.stringify(v) === JSON.stringify(k === 'roles' ? [...user.roles].sort() : (user as any)[k]);
      for (const k of ['username', 'fullName', 'email']) if (same(k, body[k])) delete body[k];
      if (same('roles', [...picked].sort())) delete body.roles;
      if (self) delete body.active;
    }
    const r = await act.run(() => (user ? api(`${base}/users/${user.userId}`, { method: 'PUT', body }) : api(`${base}/users`, { method: 'POST', body })));
    if (r) onDone(r.invitationUrl);
  }

  return (
    <Modal title={user ? tr('Edit user', 'Modifier l’utilisateur') : tr('New user', 'Nouvel utilisateur')} onClose={onClose} wide>
      <form onSubmit={submit} className="user-form">
        <div className="grid2">
          <label>{tr('Username', 'Identifiant')} *<input name="username" defaultValue={user?.username ?? ''} required pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{2,59}" autoCapitalize="none" spellCheck={false} title={tr('3-60 letters, digits, dot, dash or underscore', '3 à 60 lettres, chiffres, point, tiret ou souligné')} /></label>
          <label>{tr('Full name', 'Nom complet')} *<input name="fullName" defaultValue={user?.fullName ?? ''} required /></label>
          <label>Email<input name="email" type="email" defaultValue={user?.email ?? ''} /></label>
          <label>{tr('Designation', 'Fonction')}<input name="designation" defaultValue={user?.designation ?? ''} placeholder={tr('e.g. Accountant', 'ex. Comptable')} /></label>
          <label>{tr('Language', 'Langue')}<select name="language" defaultValue={user?.language ?? 'en'}><option value="en">English</option><option value="fr">Français</option></select></label>
          <label>{tr('Theme', 'Thème')}<select name="theme" defaultValue={user?.theme ?? 'light'}><option value="light">{tr('Light', 'Clair')}</option><option value="dark">{tr('Dark', 'Sombre')}</option></select></label>
          <label>{user ? tr('New password (optional)', 'Nouveau mot de passe (facultatif)') : tr('Password', 'Mot de passe')}<input name="password" type="password" autoComplete="new-password" minLength={12} /></label>
          <label>{tr('Confirm password', 'Confirmer le mot de passe')}<input name="password2" type="password" autoComplete="new-password" minLength={12} /></label>
        </div>
        {!user && <p className="muted small">{tr('Without a password, an invitation link is created for the email address so the person chooses their own.', 'Sans mot de passe, un lien d’invitation est créé pour l’adresse email afin que la personne choisisse le sien.')}</p>}

        <div className="toggles">
          {!self && <Toggle label={tr('Active', 'Actif')} checked={active} onChange={setActive} />}
          <Toggle label={tr('Access to all branches', 'Accès à toutes les agences')} checked={allBranches} onChange={setAllBranches} />
        </div>
        {!allBranches && (
          <div className="chips pick">
            {branches.data?.map((b) => (
              <button type="button" key={b.id} className={`chip ${branchIds.has(b.id) ? 'on' : ''}`} onClick={() => flip(branchIds, b.id, setBranchIds)}>{b.label}</button>
            ))}
          </div>
        )}

        <div className="field-label">{tr('Roles', 'Rôles')} *</div>
        <div className="chips pick">
          {roles.map((r) => (
            <button type="button" key={r.code} className={`chip ${picked.has(r.code) ? 'on' : ''}`} onClick={() => flip(picked, r.code, setPicked)}>
              {picked.has(r.code) ? '✓ ' : ''}{r.name}
            </button>
          ))}
        </div>
        <ErrorText error={act.error} />
        <div className="row end">
          <button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button>
          <button disabled={act.busy || !picked.size}>{user ? tr('Save', 'Enregistrer') : tr('Create user', 'Créer l’utilisateur')}</button>
        </div>
      </form>
    </Modal>
  );
}
