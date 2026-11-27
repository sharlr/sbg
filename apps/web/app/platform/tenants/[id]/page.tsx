'use client';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Shell } from '@/components/Shell';
import { api } from '@/lib/api';
import { date } from '@/lib/format';

function TenantDetail({ id }: { id: string }) {
  const [t, setT] = useState<any>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api(`/platform/tenants/${id}`).then(setT).catch((e) => setMsg(e.message)), [id]);
  useEffect(() => { void load(); }, [load]);

  async function action(name: 'suspend' | 'activate' | 'retry') {
    setMsg('');
    try {
      const r = await api(`/platform/tenants/${id}/${name}`, { method: 'POST' });
      if (r.invitationUrl) setMsg(`Invitation link: ${r.invitationUrl}`);
      await load();
    } catch (e: any) {
      setMsg(e.message);
    }
  }

  if (!t) return <p className="muted">{msg || 'Loading…'}</p>;
  return (
    <>
      <div className="card">
        <h2>{t.name} <span className={`badge ${t.status}`}>{t.status}</span></h2>
        <p>URL: <code>/{t.slug}</code> · Locale {t.defaultLocale} · {t.timezone}</p>
        <p>Database: <span className={`badge ${t.database?.status}`}>{t.database?.status ?? '—'}</span> · schema {t.database?.schemaVersion ?? '—'} · health <span className={`badge ${t.health}`}>{t.health}</span></p>
        <div className="row">
          {t.status === 'ACTIVE' && <button className="secondary" onClick={() => action('suspend')}>Suspend</button>}
          {t.status === 'SUSPENDED' && <button onClick={() => action('activate')}>Reactivate</button>}
          {['FAILED', 'PROVISIONING'].includes(t.status) && <button onClick={() => action('retry')}>Retry provisioning</button>}
        </div>
        {msg && <p className="muted"><code>{msg}</code></p>}
      </div>
      {t.status === 'ACTIVE' && <CreateOwner tenantId={id} onDone={load} />}
      <div className="card">
        <h2>Members</h2>
        <table>
          <thead><tr><th>Email</th><th>Account</th><th>Membership</th></tr></thead>
          <tbody>{t.members.map((m: any) => (
            <tr key={m.user.email}><td>{m.user.email}</td><td>{m.user.status}</td><td><span className={`badge ${m.status}`}>{m.status}</span></td></tr>
          ))}</tbody>
        </table>
      </div>
      <div className="card">
        <h2>Provisioning jobs</h2>
        <table>
          <thead><tr><th>Status</th><th>Step</th><th>Attempts</th><th>Error</th><th>Updated</th></tr></thead>
          <tbody>{t.jobs.map((j: any) => (
            <tr key={j.id}><td><span className={`badge ${j.status}`}>{j.status}</span></td><td>{j.step}</td><td>{j.attempts}</td>
              <td className="error">{j.errorCode ?? ''}</td><td className="muted">{date(j.updatedAt, 'en', true)}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

export default function TenantDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <Shell title="Platform · Tenant">{(me) => (me.isPlatformAdmin ? <TenantDetail id={id} /> : <p className="error">Permission denied</p>)}</Shell>;
}

/** Creates a tenant super-admin: set a password now, or leave it empty to get a one-time invitation link. */
function CreateOwner({ tenantId, onDone }: { tenantId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ email: string; status: string; invitationUrl?: string } | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const password = String(f.get('password') ?? '');
    if (password && password !== f.get('confirm')) return setError('Passwords do not match');
    setBusy(true);
    setError('');
    setResult(null);
    try {
      setResult(await api(`/platform/tenants/${tenantId}/owners`, { method: 'POST', body: { email: f.get('email'), ...(password && { password }) } }));
      form.reset();
      onDone();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>Create super admin</h2>
      <p className="muted">Gives full owner rights in this company. Set a password to activate the account now, or leave it empty to get a one-time invitation link. An existing account keeps its own password and is simply granted access.</p>
      <form onSubmit={submit}>
        <div className="grid3">
          <label>Email<input name="email" type="email" required autoComplete="off" /></label>
          <label>Password (optional, 12+ chars)<input name="password" type="password" minLength={12} autoComplete="new-password" /></label>
          <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" /></label>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={busy}>{busy ? 'Creating…' : 'Create super admin'}</button>
      </form>
      {result && (
        <p className="ok">
          {result.email}: {result.status === 'ACTIVE' ? 'active — can sign in now.' : 'invited.'}
          {result.invitationUrl && <><br />One-time invitation link (shown once): <code>{result.invitationUrl}</code></>}
        </p>
      )}
    </div>
  );
}
