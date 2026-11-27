'use client';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { AuthFrame } from '@/components/AuthFrame';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

/** The token travels in the URL fragment (#…), which browsers never send to the server or write to access logs. */
export default function AcceptInvitationPage() {
  const { tr } = useI18n();
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    setToken(window.location.hash.slice(1));
    history.replaceState(null, '', '/invite'); // drop the token from the address bar and history
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('password') !== f.get('confirm')) return setError(tr('Passwords do not match', 'Les mots de passe ne correspondent pas'));
    try {
      await api('/auth/invitations/accept', { method: 'POST', body: { token, password: f.get('password') } });
      setDone(true);
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <AuthFrame title={tr('Accept invitation', 'Accepter l’invitation')}>
      {done ? (
        <p className="ok">{tr('Invitation accepted.', 'Invitation acceptée.')} <Link href="/login">{tr('Sign in', 'Se connecter')}</Link></p>
      ) : !token ? (
        <p className="error">{tr('This invitation link is incomplete.', 'Ce lien d’invitation est incomplet.')}</p>
      ) : (
        <form onSubmit={submit}>
          <p className="muted">{tr('Choose a password (at least 12 characters). If you already have an account, your existing password is kept.', 'Choisissez un mot de passe (12 caractères minimum). Si vous avez déjà un compte, votre mot de passe actuel est conservé.')}</p>
          <label>{tr('Password', 'Mot de passe')}<input name="password" type="password" minLength={12} autoComplete="new-password" required /></label>
          <label>{tr('Confirm password', 'Confirmer le mot de passe')}<input name="confirm" type="password" minLength={12} autoComplete="new-password" required /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="wide">{tr('Accept', 'Accepter')}</button>
        </form>
      )}
    </AuthFrame>
  );
}
