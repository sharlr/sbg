'use client';
import { useEffect } from 'react';
import { Avatar } from '@/components/Avatar';
import { useTenant } from '@/components/TenantShell';
import { Card, Empty, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

interface Session {
  id: string; current: boolean; ip: string | null; userAgent: string | null; connectedAt: string; lastSeenAt: string; module: string | null; client: 'web' | 'mobile';
  user: { id: string; displayName: string | null; username: string | null; email: string | null; avatarData: string | null };
}

/** "Chrome 131 · Windows" from a user-agent string (good enough for a quick look; the full string is in the tooltip). */
function device(ua: string | null) {
  if (!ua) return '—';
  if (/okhttp|nexussbg|sbg-employee/i.test(ua)) return '📱 Nexus SBG app';
  const browser = /Edg\/(\d+)/.exec(ua) ? `Edge ${/Edg\/(\d+)/.exec(ua)![1]}`
    : /OPR\/(\d+)/.exec(ua) ? `Opera ${/OPR\/(\d+)/.exec(ua)![1]}`
    : /Firefox\/(\d+)/.exec(ua) ? `Firefox ${/Firefox\/(\d+)/.exec(ua)![1]}`
    : /Chrome\/(\d+)/.exec(ua) ? `Chrome ${/Chrome\/(\d+)/.exec(ua)![1]}`
    : /Version\/(\d+).*Safari/.exec(ua) ? `Safari ${/Version\/(\d+)/.exec(ua)![1]}`
    : /node|undici/i.test(ua) ? 'API client' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}

const MODULES: Record<string, [string, string]> = {
  dashboard: ['Dashboard', 'Tableau de bord'], docs: ['Sales & purchases', 'Ventes & achats'], r: ['Records', 'Fiches'], payments: ['Payments', 'Règlements'],
  journals: ['Accounting', 'Comptabilité'], reports: ['Reports', 'Rapports'], settings: ['Settings', 'Paramètres'], users: ['Users', 'Utilisateurs'],
  visits: ['Visits', 'Visites'], stock: ['Stock', 'Stock'], payroll: ['Payroll', 'Paie'], expenses: ['Expenses', 'Dépenses'], audit: ['Audit trail', 'Piste d’audit'],
  backups: ['Backups', 'Sauvegardes'], sessions: ['Connected users', 'Utilisateurs connectés'], banking: ['Bank & cash', 'Banque & caisse'],
};

export default function SessionsPage() {
  const { base } = useTenant();
  const { tr, L, locale } = useI18n();
  const list = useApi<Session[]>(`${base}/sessions`);
  const act = useAction();
  const { reload } = list;
  useEffect(() => { const t = setInterval(() => void reload(), 15_000); return () => clearInterval(t); }, [reload]);

  const ago = (v: string) => {
    const s = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 1000));
    const rtf = new Intl.RelativeTimeFormat(locale === 'fr' ? 'fr' : 'en', { numeric: 'auto' });
    return s < 60 ? rtf.format(-s, 'second') : s < 3600 ? rtf.format(-Math.round(s / 60), 'minute') : rtf.format(-Math.round(s / 3600), 'hour');
  };
  const moduleName = (m: string | null) => {
    if (!m) return '—';
    if (m === 'OTHER_COMPANY') return tr('Another company', 'Autre société');
    const [head, sub] = m.split('/');
    const name = MODULES[head] ? L(MODULES[head]) : head;
    return sub && head !== 'r' ? `${name} · ${sub}` : sub ? sub.replace(/-/g, ' ') : name;
  };

  async function signOut(s: Session) {
    const who = s.user.displayName || s.user.username || s.user.email;
    if (!confirm(tr(`Sign ${who} out of this device?`, `Déconnecter ${who} de cet appareil ?`))) return;
    if (await act.run(() => api(`${base}/sessions/${s.id}/revoke`, { method: 'POST' }))) await reload();
  }
  async function block(s: Session) {
    const who = s.user.displayName || s.user.username || s.user.email;
    if (!confirm(tr(`Block ${who}? They are signed out and can no longer open this company until reactivated in Users.`, `Bloquer ${who} ? La personne est déconnectée et ne peut plus ouvrir cette société jusqu’à réactivation dans Utilisateurs.`))) return;
    if (await act.run(() => api(`${base}/users/${s.user.id}/revoke`, { method: 'POST' }))) {
      await api(`${base}/sessions/${s.id}/revoke`, { method: 'POST' }).catch(() => undefined);
      await reload();
    }
  }

  const people = new Set((list.data ?? []).map((s) => s.user.id)).size;
  return (
    <>
      <div className="page-head">
        <h1>{tr('Connected users', 'Utilisateurs connectés')}</h1>
        <div className="row">
          <span className="muted">{tr(`${people} people · ${list.data?.length ?? 0} sessions · refreshes every 15 s`, `${people} personnes · ${list.data?.length ?? 0} sessions · actualisé toutes les 15 s`)}</span>
          <button className="secondary" onClick={() => void reload()} disabled={list.loading}>↻ {tr('Refresh', 'Actualiser')}</button>
        </div>
      </div>
      <ErrorText error={list.error || act.error} />
      {list.data && !list.data.length && <Card><Empty>{tr('Nobody is connected right now.', 'Personne n’est connecté pour le moment.')}</Empty></Card>}
      {(['web', 'mobile'] as const).map((client) => {
        const group = (list.data ?? []).filter((s) => s.client === client);
        if (!group.length) return null;
        const title = client === 'web' ? tr('💻 Web console', '💻 Console web') : tr('📱 Mobile app', '📱 Application mobile');
        return (
          <Card key={client} title={<>{title} <span className="muted small">· {group.length}</span></>}>
            <div className="table-wrap">
              <table>
                <thead><tr><th>{tr('User', 'Utilisateur')}</th><th>{tr('Module', 'Module')}</th><th>{tr('Device', 'Appareil')}</th><th>{tr('Connected', 'Connecté')}</th><th>{tr('Last activity', 'Dernière activité')}</th><th>{tr('Actions', 'Actions')}</th></tr></thead>
                <tbody>{group.map((s) => {
                  const name = s.user.displayName || s.user.username || s.user.email || '?';
                  const fresh = Date.now() - new Date(s.lastSeenAt).getTime() < 5 * 60_000;
                  return (
                    <tr key={s.id}>
                      <td>
                        <div className="u-cell">
                          <span className="u-presence"><Avatar name={name} src={s.user.avatarData} /><i className={fresh ? 'on' : ''} /></span>
                          <div>
                            <div className="u-name">{name}{s.current && <span className="chip on small">{tr('This session', 'Cette session')}</span>}</div>
                            <div className="muted small">{s.user.username ? `@${s.user.username}` : s.user.email}</div>
                          </div>
                        </div>
                      </td>
                      <td>{moduleName(s.module)}</td>
                      <td title={s.userAgent ?? ''}>{device(s.userAgent)}<div className="muted small">{s.ip}</div></td>
                      <td>{ago(s.connectedAt)}</td>
                      <td>{ago(s.lastSeenAt)}</td>
                      <td className="actions">
                        {!s.current && <button className="link" title={tr('Sign out this device', 'Déconnecter cet appareil')} onClick={() => signOut(s)}>⏻ {tr('Sign out', 'Déconnecter')}</button>}
                        {!s.current && <button className="link danger" title={tr('Revoke access to this company', 'Révoquer l’accès à cette société')} onClick={() => block(s)}>⛔ {tr('Block', 'Bloquer')}</button>}
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          </Card>
        );
      })}
    </>
  );
}
