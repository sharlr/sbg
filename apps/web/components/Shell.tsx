'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, type Me } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { AppFrame, type NavGroup } from './AppFrame';

/** Frame for pages outside a tenant (workspace picker, platform administration). */
export function Shell({ title, children }: { title: string; children: (me: Me) => ReactNode }) {
  const router = useRouter();
  const { tr } = useI18n();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Me>('/auth/me').then(setMe).catch((e) => {
      if (e instanceof ApiError && e.status === 401) router.replace('/login');
      else setError(e.message);
    });
  }, [router]);

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/login');
  }

  if (!me) return <main className="center-page">{error ? <p className="error">{error}</p> : <p className="muted">{tr('Loading…', 'Chargement…')}</p>}</main>;
  const groups: NavGroup[] = [
    { key: 'ws', label: tr('Workspaces', 'Sociétés'), icon: 'briefcase', items: [{ href: '/select-tenant', label: tr('My companies', 'Mes sociétés') }] },
    ...(me.isPlatformAdmin ? [{ key: 'platform', label: 'Platform', icon: 'shield', items: [{ href: '/platform/tenants', label: tr('Tenants', 'Locataires') }, { href: '/platform/users', label: tr('Users', 'Utilisateurs') }] }] : []),
  ];
  return (
    <AppFrame subtitle={me.isPlatformAdmin ? 'Platform administration' : tr('Workspaces', 'Sociétés')} breadcrumb={title.toUpperCase()}
      groups={groups} profileHref="/profile" onLogout={logout}
      user={{ name: me.user.displayName || me.user.username || (me.user.email ?? '').split('@')[0], role: me.isPlatformAdmin ? 'Platform admin' : tr('Member', 'Membre'), avatar: me.user.avatarData }}>
      <div className="page-head"><h1>{title}</h1></div>
      {children(me)}
    </AppFrame>
  );
}
