'use client';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { api, type Me } from '@/lib/api';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { resizeAvatar } from '@/lib/image';
import { Card, ErrorText, useAction } from './ui';

/** Own profile: display name, avatar and password. Used inside a company and on the platform pages. */
export function ProfileForm({ me, onSaved }: { me: Me; onSaved: () => void }) {
  const { tr, locale } = useI18n();
  const [avatar, setAvatar] = useState<string | null | undefined>(undefined); // undefined = unchanged
  const [savedMsg, setSavedMsg] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const act = useAction();
  const pw = useAction();
  const shown = avatar === undefined ? me.user.avatarData : avatar;
  const initials = (me.user.displayName || me.user.username || me.user.email || '?').split(/[\s@.]+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    try { setAvatar(await resizeAvatar(f)); } catch (err: any) { act.setError(err.message); }
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSavedMsg('');
    const f = new FormData(e.currentTarget);
    const body: Record<string, unknown> = { displayName: String(f.get('displayName') ?? '').trim() || null };
    if (avatar !== undefined) body.avatarData = avatar;
    if (await act.run(() => api('/auth/me', { method: 'PATCH', body }))) { setSavedMsg(tr('Profile saved.', 'Profil enregistré.')); onSaved(); }
  }

  async function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPwMsg('');
    const form = e.currentTarget;
    const f = new FormData(form);
    if (f.get('newPassword') !== f.get('confirm')) return pw.setError(tr('The new passwords do not match', 'Les nouveaux mots de passe ne correspondent pas'));
    const ok = await pw.run(() => api('/auth/me/password', { method: 'POST', body: { currentPassword: f.get('currentPassword'), newPassword: f.get('newPassword') } }));
    if (ok) { form.reset(); setPwMsg(tr('Password changed. Other devices have been signed out.', 'Mot de passe modifié. Les autres appareils ont été déconnectés.')); }
  }

  return (
    <>
      <form onSubmit={save}>
        <Card title={tr('Profile', 'Profil')}>
          <div className="profile-head">
            <div className="profile-avatar">{shown ? <img src={shown} alt="" /> : <span>{initials}</span>}</div>
            <div>
              <label>{tr('Photo', 'Photo')}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={pick} /></label>
              {shown && <button type="button" className="link danger" onClick={() => setAvatar(null)}>{tr('Remove photo', 'Retirer la photo')}</button>}
            </div>
          </div>
          <div className="grid2">
            <label>{tr('Display name', 'Nom affiché')}<input name="displayName" defaultValue={me.user.displayName ?? ''} placeholder="Sharl RAJAN" maxLength={120} /></label>
            {me.user.username && <label>{tr('Username', 'Identifiant')}<input value={me.user.username} disabled /></label>}
            <label>Email<input value={me.user.email ?? ''} disabled /></label>
          </div>
          {me.user.lastLoginAt && <p className="muted">{tr('Last sign-in', 'Dernière connexion')}: {date(me.user.lastLoginAt, locale, true)}</p>}
          <ErrorText error={act.error} />
          <div className="row"><button disabled={act.busy}>{tr('Save profile', 'Enregistrer le profil')}</button>{savedMsg && <span className="ok">{savedMsg}</span>}</div>
        </Card>
      </form>
      <form onSubmit={changePassword}>
        <Card title={tr('Change password', 'Changer le mot de passe')}>
          <div className="grid3">
            <label>{tr('Current password', 'Mot de passe actuel')}<input name="currentPassword" type="password" autoComplete="current-password" required /></label>
            <label>{tr('New password (12+ characters)', 'Nouveau mot de passe (12+ caractères)')}<input name="newPassword" type="password" minLength={12} autoComplete="new-password" required /></label>
            <label>{tr('Confirm new password', 'Confirmer')}<input name="confirm" type="password" minLength={12} autoComplete="new-password" required /></label>
          </div>
          <ErrorText error={pw.error} />
          <div className="row"><button disabled={pw.busy}>{tr('Change password', 'Changer le mot de passe')}</button>{pwMsg && <span className="ok">{pwMsg}</span>}</div>
        </Card>
      </form>
    </>
  );
}
