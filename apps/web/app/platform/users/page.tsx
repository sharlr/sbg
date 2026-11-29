'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Shell } from '@/components/Shell';
import { Badge, Card, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date } from '@/lib/format';

interface UserRow {
  id: string; email: string | null; username: string | null; displayName: string | null; status: string; mfaEnabled: boolean;
  locked: boolean; lockedUntil: string | null; failedLoginCount: number; createdAt: string; lastLoginAt: string | null;
  isPlatformAdmin: boolean; activeSessions: number;
  memberships: { status: string; tenant: { id: string; name: string; slug: string; status: string } }[];
}

const label = (u: UserRow) => u.displayName || u.username || u.email || u.id;

function Users({ selfId }: { selfId: string }) {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const list = useApi<UserRow[]>(`/platform/users${search ? `?q=${encodeURIComponent(search)}` : ''}`);
  const act = useAction();
  const [adding, setAdding] = useState(false);
  const [pwFor, setPwFor] = useState<UserRow | null>(null);
  const [notice, setNotice] = useState('');

  async function run(u: UserRow, path: string, body: object, confirmText?: string, done?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setNotice('');
    if (await act.run(() => api(`/platform/users/${u.id}/${path}`, { method: 'POST', body }))) {
      if (done) setNotice(done);
      await list.reload();
    }
  }

  const rows = list.data ?? [];
  return (
    <>
      <Card title={`Users (${rows.length})`} actions={<button onClick={() => setAdding(true)}>+ Add platform administrator</button>}>
        <form className="row" onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); }}>
          <input placeholder="Search by email, username or name" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="secondary">Search</button>
          {search && <button type="button" className="secondary" onClick={() => { setQ(''); setSearch(''); }}>Clear</button>}
        </form>
        <ErrorText error={list.error || act.error} />
        {notice && <p className="ok" role="status">{notice}</p>}
        <div className="table-wrap">
          <table>
            <thead><tr><th>User</th><th>Status</th><th>Companies</th><th>Last login</th><th>Sessions</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.map((u) => {
                const self = u.id === selfId;
                return (
                  <tr key={u.id}>
                    <td>
                      <strong>{label(u)}</strong>{self && <span className="muted"> (you)</span>}
                      {u.email && label(u) !== u.email && <div className="muted small">{u.email}</div>}
                      {u.isPlatformAdmin && <div><span className="badge ACTIVE">Platform admin</span></div>}
                    </td>
                    <td>
                      <Badge value={u.status} />
                      {u.locked && <div className="warn-text small">Locked until {date(u.lockedUntil, 'en', true)}</div>}
                      {!u.locked && u.failedLoginCount > 0 && <div className="muted small">{u.failedLoginCount} failed attempt(s)</div>}
                    </td>
                    <td>
                      {u.memberships.length ? u.memberships.map((m) => (
                        <div key={m.tenant.id}><Link href={`/platform/tenants/${m.tenant.id}`}>{m.tenant.name}</Link> <span className="muted small">/{m.tenant.slug} · {m.status}</span></div>
                      )) : <span className="muted">—</span>}
                    </td>
                    <td className="muted">{u.lastLoginAt ? date(u.lastLoginAt, 'en', true) : 'Never'}</td>
                    <td>{u.activeSessions}</td>
                    <td>
                      <div className="row">
                        {u.status !== 'DISABLED' && <button className="link" onClick={() => setPwFor(u)}>Set password</button>}
                        {u.locked && <button className="link" disabled={act.busy} onClick={() => run(u, 'unlock', {}, undefined, `${label(u)} unlocked.`)}>Unlock</button>}
                        {u.activeSessions > 0 && !self && <button className="link" disabled={act.busy}
                          onClick={() => run(u, 'sessions/revoke', {}, `Sign ${label(u)} out of every device?`, `${label(u)} signed out everywhere.`)}>Sign out everywhere</button>}
                        {!self && (['DISABLED', 'LOCKED'].includes(u.status)
                          ? <button className="link" disabled={act.busy} onClick={() => run(u, 'enable', {}, undefined, `${label(u)} enabled.`)}>Enable</button>
                          : <button className="link danger" disabled={act.busy}
                            onClick={() => run(u, 'disable', {}, `Disable ${label(u)}? They are signed out at once and cannot log in to any company until enabled again.`, `${label(u)} disabled.`)}>Disable</button>)}
                        {!self && u.status === 'ACTIVE' && (u.isPlatformAdmin
                          ? <button className="link danger" disabled={act.busy} onClick={() => run(u, 'platform-admin', { grant: false }, `Remove platform admin rights from ${label(u)}?`)}>Remove platform admin</button>
                          : <button className="link" disabled={act.busy} onClick={() => run(u, 'platform-admin', { grant: true }, `Give ${label(u)} full platform admin rights (all companies and users)?`)}>Make platform admin</button>)}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      {adding && <AddAdmin onClose={() => setAdding(false)} onDone={() => { setAdding(false); setNotice('Platform administrator added.'); void list.reload(); }} />}
      {pwFor && <SetPassword user={pwFor} onClose={() => setPwFor(null)} onDone={() => { setNotice(`New password set for ${label(pwFor)}; they were signed out of other devices.`); setPwFor(null); void list.reload(); }} />}
    </>
  );
}

function AddAdmin({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const act = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (await act.run(() => api('/platform/users', { method: 'POST', body: f }))) onDone();
  }
  return (
    <Modal title="Add platform administrator" onClose={onClose}>
      <p className="muted">A platform administrator manages companies and users. To give someone access to a company, add them as an owner from the company page instead.</p>
      <form onSubmit={submit}>
        <label>Email<input name="email" type="email" required /></label>
        <label>Display name<input name="displayName" maxLength={120} /></label>
        <label>Password<input name="password" type="password" minLength={12} required autoComplete="new-password" /></label>
        <ErrorText error={act.error} />
        <button disabled={act.busy}>Add</button>
      </form>
    </Modal>
  );
}

function SetPassword({ user, onClose, onDone }: { user: UserRow; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('password') !== f.get('confirm')) return act.setError('The two passwords do not match');
    if (await act.run(() => api(`/platform/users/${user.id}/password`, { method: 'POST', body: { password: f.get('password') } }))) onDone();
  }
  return (
    <Modal title={`Set password · ${label(user)}`} onClose={onClose}>
      <p className="muted">The account is unlocked{user.status === 'INVITED' ? ' and activated' : ''}, and signed out of all devices. Give the new password to the user privately.</p>
      <form onSubmit={submit}>
        <label>New password<input name="password" type="password" minLength={12} required autoComplete="new-password" /></label>
        <label>Confirm password<input name="confirm" type="password" minLength={12} required autoComplete="new-password" /></label>
        <ErrorText error={act.error} />
        <button disabled={act.busy}>Set password</button>
      </form>
    </Modal>
  );
}

export default function PlatformUsersPage() {
  return <Shell title="Platform · Users">{(me) => (me.isPlatformAdmin ? <Users selfId={me.user.id} /> : <p className="error">Permission denied</p>)}</Shell>;
}
