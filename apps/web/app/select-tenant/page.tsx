'use client';
import Link from 'next/link';
import { Shell } from '@/components/Shell';

export default function SelectTenantPage() {
  return (
    <Shell title="Your workspaces">
      {(me) => (
        <div className="card">
          {me.tenants.length === 0 && <p className="muted">You are not a member of any workspace yet.</p>}
          <ul>
            {me.tenants.map((t) => (
              <li key={t.slug}>
                {t.status === 'ACTIVE' ? <Link href={`/${t.slug}/dashboard`}>{t.name}</Link> : t.name}{' '}
                <span className={`badge ${t.status}`}>{t.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Shell>
  );
}
