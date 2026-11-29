'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Shell } from '@/components/Shell';
import { api } from '@/lib/api';
import { date } from '@/lib/format';

interface TenantRow {
  id: string; name: string; slug: string; status: string; createdAt: string;
  database: { status: string; schemaVersion: string | null } | null;
}

function Tenants() {
  const [rows, setRows] = useState<TenantRow[]>([]);
  const [error, setError] = useState('');
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<TenantRow[]>('/platform/tenants').then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    setResult(null);
    try {
      setResult(await api('/platform/tenants', { method: 'POST', body: f }));
      form.reset();
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="card">
        <h2>Create tenant</h2>
        <form onSubmit={create}>
          <div className="grid2">
            <label>Company name<input name="name" required minLength={2} /></label>
            <label>URL slug<input name="slug" required pattern="[a-z0-9][a-z0-9\-]{1,61}[a-z0-9]" placeholder="nexus-rajan" /></label>
            <label>Administrator email<input name="adminEmail" type="email" required /></label>
            <label>Administrator password<input name="adminPassword" type="password" minLength={12} required autoComplete="new-password" placeholder="At least 12 characters" /></label>
            <label>Base currency<input name="baseCurrency" defaultValue="DJF" pattern="[A-Z]{3}" required /></label>
            <label>Default language
              <select name="defaultLocale" defaultValue="fr"><option value="fr">Français</option><option value="en">English</option></select>
            </label>
            <label>Timezone<input name="timezone" defaultValue="Africa/Djibouti" required /></label>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <button disabled={busy}>{busy ? 'Provisioning… (can take ~10s)' : 'Create tenant'}</button>
        </form>
        {result && (
          <p className={result.status === 'ACTIVE' ? 'ok' : 'error'}>
            {result.slug}: {result.status}{result.errorCode && ` (${result.errorCode})`}
            {result.status === 'ACTIVE' && <><br />Login address: <a href={`/${result.slug}`}>{`${window.location.origin}/${result.slug}`}</a></>}
            {result.existingAccount && <><br />This email already had an account: it keeps its current password (change it in Platform · Users if needed).</>}
          </p>
        )}
      </div>
      <div className="card">
        <h2>Tenants</h2>
        <table>
          <thead><tr><th>Name</th><th>Slug</th><th>Status</th><th>Database</th><th>Schema</th><th>Created</th></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <td><Link href={`/platform/tenants/${t.id}`}>{t.name}</Link></td>
                <td><a href={`/${t.slug}`} target="_blank" rel="noreferrer">/{t.slug}</a></td>
                <td><span className={`badge ${t.status}`}>{t.status}</span></td>
                <td><span className={`badge ${t.database?.status}`}>{t.database?.status ?? '—'}</span></td>
                <td className="muted">{t.database?.schemaVersion ?? '—'}</td>
                <td className="muted">{date(t.createdAt, 'en', true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function PlatformTenantsPage() {
  return <Shell title="Platform · Tenants">{(me) => (me.isPlatformAdmin ? <Tenants /> : <p className="error">Permission denied</p>)}</Shell>;
}
