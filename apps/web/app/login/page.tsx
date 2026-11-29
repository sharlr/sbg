'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { AuthFrame } from '@/components/AuthFrame';
import { api, type Me } from '@/lib/api';
import { armLoginBell } from '@/lib/bell';
import { useI18n } from '@/lib/i18n';

export default function LoginPage() {
  const router = useRouter();
  const { tr, setLocale } = useI18n();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    armLoginBell(); // must run in the click so the browser allows the chime
    setBusy(true);
    setError('');
    try {
      await api('/auth/login', { method: 'POST', body: { email: f.get('email'), password: f.get('password') } });
      const me = await api<Me>('/auth/me');
      // Apply the preferences set on the user account (theme, language) on this device.
      if (me.user.theme === 'light' || me.user.theme === 'dark') { localStorage.setItem('sbg.theme', me.user.theme); document.documentElement.dataset.theme = me.user.theme; }
      if (me.user.locale === 'en' || me.user.locale === 'fr') setLocale(me.user.locale);
      // Signed in from a company's address (/<slug> → /login?tenant=<slug>): go back to that company.
      const wanted = me.tenants.find((t) => t.slug === new URLSearchParams(window.location.search).get('tenant'));
      router.replace(wanted ? `/${wanted.slug}/dashboard` : me.tenants.length === 1 ? `/${me.tenants[0].slug}/dashboard`
        : me.isPlatformAdmin && !me.tenants.length ? '/platform/tenants' : '/select-tenant');
    } catch (err: any) {
      setError(err.status === 429 ? tr('Too many attempts. Please wait a minute.', 'Trop de tentatives. Patientez une minute.') : err.message);
      setBusy(false);
    }
  }

  return (
    <AuthFrame title={tr('Sign in', 'Connexion')}>
      <form onSubmit={submit}>
        <label>{tr('Email or username', 'Email ou identifiant')}<input name="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus /></label>
        <label>{tr('Password', 'Mot de passe')}<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="wide" disabled={busy}>{busy ? tr('Signing in…', 'Connexion…') : tr('Sign in', 'Se connecter')}</button>
      </form>
    </AuthFrame>
  );
}
